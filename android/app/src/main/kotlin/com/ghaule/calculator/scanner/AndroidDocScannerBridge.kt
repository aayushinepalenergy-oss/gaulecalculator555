package com.ghaule.calculator.scanner

import android.app.Activity
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import com.ghaule.calculator.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Local-only Phone Storage Bridge for GAULE Document Scanner.
 *
 * Security & Storage Policy Guarantees:
 * - Saves scanned documents directly to Device Phone Storage (`Documents/GAULE Scanner/<scope>/`)
 *   via MediaStore (Android 10+) or public Documents directory / SAF picker fallback.
 * - NEVER stores user documents inside APK assets or Firebase/Cloud Sync.
 * - Strictly isolates per-user metadata index inside `filesDir/gaule_scanner_index/<safeScope>.json`.
 * - Supports chunked streaming writes & reads so 50 MB+ documents never hit JNI/WebView limits.
 */
class AndroidDocScannerBridge(
    private val activity: Activity,
    private val onRequestSafExport: (pendingFile: File, displayName: String, mimeType: String, callbackId: String) -> Unit,
    private val onRequestSafSaveNew: (pendingFile: File, displayName: String, mimeType: String, metaJson: String) -> Unit,
    private val onRequestCameraXScan: ((facingMode: String) -> Unit)? = null,
    private val isTrustedOrigin: () -> Boolean = { true }
) {

    private data class PendingUpload(
        val token: String,
        val scope: String,
        val docId: String,
        val fileName: String,
        val mimeType: String,
        val tempFile: File,
        val stream: FileOutputStream
    )

    private val pendingUploads = ConcurrentHashMap<String, PendingUpload>()
    private val indexLock = Any()

    private fun sanitizeScope(rawScope: String?): String {
        val clean = (rawScope ?: "local").trim().replace(Regex("[^a-zA-Z0-9_-]"), "_")
        return if (clean.isBlank()) "local" else clean.take(64)
    }

    private fun sanitizeFileName(rawName: String): String {
        val clean = rawName.trim().replace(Regex("[^a-zA-Z0-9._\\-\\s]"), "_").replace(Regex("\\s+"), "_")
        return if (clean.isBlank()) "GAULE_Scan_${System.currentTimeMillis()}.pdf" else clean.take(120)
    }

    private fun getIndexFile(scope: String): File {
        val dir = File(activity.filesDir, "gaule_scanner_index").apply { mkdirs() }
        return File(dir, "${sanitizeScope(scope)}.json")
    }

    private fun readIndexArray(scope: String): JSONArray {
        synchronized(indexLock) {
            val file = getIndexFile(scope)
            if (!file.exists()) return JSONArray()
            return runCatching {
                JSONArray(file.readText(Charsets.UTF_8))
            }.getOrElse { JSONArray() }
        }
    }

    private fun writeIndexArray(scope: String, arr: JSONArray) {
        synchronized(indexLock) {
            val file = getIndexFile(scope)
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(arr.toString(), Charsets.UTF_8)
            tmp.renameTo(file)
        }
    }

    private fun findRecordById(scope: String, docId: String): JSONObject? {
        val arr = readIndexArray(scope)
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            if (obj.optString("id") == docId) return obj
        }
        return null
    }

    @JavascriptInterface
    fun isAvailable(): Boolean = isTrustedOrigin()

    @JavascriptInterface
    fun getPreferredStorageLabel(): String {
        if (!isTrustedOrigin()) return ""
        return "Documents/GAULE Scanner/"
    }

    @JavascriptInterface
    fun launchCameraXScanner(facingMode: String): Boolean {
        if (!isTrustedOrigin()) return false
        val launcher = onRequestCameraXScan ?: return false
        launcher.invoke(if (facingMode == "user") "user" else "environment")
        return true
    }

    @JavascriptInterface
    fun beginFileWrite(scope: String, docId: String, fileName: String, mimeType: String): String {
        if (!isTrustedOrigin()) {
            return JSONObject().put("success", false).put("error", "Untrusted origin").toString()
        }
        return try {
            val token = UUID.randomUUID().toString()
            val cacheSubdir = File(activity.cacheDir, "scanner_staging").apply { mkdirs() }
            val tempFile = File(cacheSubdir, "${token}_${sanitizeFileName(fileName)}")
            val stream = FileOutputStream(tempFile, false)
            pendingUploads[token] = PendingUpload(
                token = token,
                scope = sanitizeScope(scope),
                docId = docId.ifBlank { "doc_${System.currentTimeMillis()}" },
                fileName = sanitizeFileName(fileName),
                mimeType = mimeType.ifBlank { "application/pdf" },
                tempFile = tempFile,
                stream = stream
            )
            JSONObject().put("success", true).put("token", token).toString()
        } catch (t: Throwable) {
            JSONObject().put("success", false).put("error", "Unable to start file write").toString()
        }
    }

    @JavascriptInterface
    fun appendFileChunk(token: String, base64Chunk: String): Boolean {
        if (!isTrustedOrigin()) return false
        val upload = pendingUploads[token] ?: return false
        return try {
            val clean = if (base64Chunk.contains(",")) base64Chunk.substringAfter(",") else base64Chunk
            val bytes = Base64.decode(clean, Base64.DEFAULT)
            upload.stream.write(bytes)
            true
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun abortFileWrite(token: String) {
        if (!isTrustedOrigin()) return
        val upload = pendingUploads.remove(token) ?: return
        runCatching { upload.stream.close() }
        runCatching { upload.tempFile.delete() }
    }

    @JavascriptInterface
    fun commitFileWrite(token: String, metaJson: String): String {
        if (!isTrustedOrigin()) {
            return JSONObject().put("success", false).put("error", "Untrusted origin").toString()
        }
        val upload = pendingUploads.remove(token)
            ?: return JSONObject().put("success", false).put("error", "Upload session expired").toString()

        return try {
            upload.stream.flush()
            upload.stream.close()

            val meta = runCatching { JSONObject(metaJson) }.getOrElse { JSONObject() }
            val sizeBytes = upload.tempFile.length()
            val savedResult = saveFileToDocumentsFolder(upload.tempFile, upload.scope, upload.fileName, upload.mimeType)

            if (!savedResult.success) {
                // Storage fallback: offer Android Storage Access Framework (SAF) Document Picker
                onRequestSafSaveNew(upload.tempFile, upload.fileName, upload.mimeType, metaJson)
                return JSONObject()
                    .put("success", false)
                    .put("needsSafPicker", true)
                    .put("error", savedResult.error ?: "Choose a save location in device storage")
                    .toString()
            }

            runCatching { upload.tempFile.delete() }

            val now = System.currentTimeMillis()
            val record = JSONObject().apply {
                put("id", upload.docId)
                put("ownerScope", upload.scope)
                put("name", meta.optString("name", upload.fileName.substringBeforeLast('.')))
                put("fileName", upload.fileName)
                put("category", meta.optString("category", "Other"))
                put("format", meta.optString("format", "pdf"))
                put("mimeType", upload.mimeType)
                put("pageCount", meta.optInt("pageCount", 1))
                put("sizeBytes", sizeBytes)
                put("width", meta.optInt("width", 0))
                put("height", meta.optInt("height", 0))
                put("storageLocation", savedResult.displayPath)
                put("contentUri", savedResult.contentUri ?: "")
                put("localFilePath", savedResult.localFilePath ?: "")
                put("thumbnailDataUrl", meta.optString("thumbnailDataUrl", ""))
                put("createdAt", meta.optLong("createdAt", now))
                put("updatedAt", now)
            }

            upsertRecord(upload.scope, record)

            JSONObject()
                .put("success", true)
                .put("record", record)
                .toString()
        } catch (_: Throwable) {
            runCatching { upload.tempFile.delete() }
            JSONObject().put("success", false).put("error", "Unable to save document to phone storage").toString()
        }
    }

    fun upsertRecord(scope: String, record: JSONObject) {
        val arr = readIndexArray(scope)
        val next = JSONArray()
        val targetId = record.optString("id")
        next.put(record)
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            if (item.optString("id") != targetId) {
                next.put(item)
            }
        }
        writeIndexArray(scope, next)
    }

    private data class SaveOutcome(
        val success: Boolean,
        val displayPath: String = "",
        val contentUri: String? = null,
        val localFilePath: String? = null,
        val error: String? = null
    )

    private fun saveFileToDocumentsFolder(
        sourceFile: File,
        scope: String,
        fileName: String,
        mimeType: String
    ): SaveOutcome {
        val relativeFolder = "${Environment.DIRECTORY_DOCUMENTS}/GAULE Scanner/$scope"
        val displayPath = "Documents/GAULE Scanner/$scope/$fileName"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return try {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                    put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, relativeFolder)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val resolver = activity.contentResolver
                val collection = MediaStore.Files.getContentUri("external")
                val uri = resolver.insert(collection, values)
                    ?: return SaveOutcome(false, error = "MediaStore insert failed")

                resolver.openOutputStream(uri)?.use { out ->
                    FileInputStream(sourceFile).use { input ->
                        input.copyTo(out, 64 * 1024)
                    }
                } ?: return SaveOutcome(false, error = "Unable to write output stream")

                values.clear()
                values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                resolver.update(uri, values, null, null)

                SaveOutcome(
                    success = true,
                    displayPath = displayPath,
                    contentUri = uri.toString(),
                    localFilePath = null
                )
            } catch (t: Throwable) {
                SaveOutcome(false, error = t.message)
            }
        }

        return try {
            @Suppress("DEPRECATION")
            val publicDocs = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
                "GAULE Scanner/$scope"
            )
            val targetDir = if ((publicDocs.exists() || publicDocs.mkdirs()) && publicDocs.canWrite()) {
                publicDocs
            } else {
                val extDocs = activity.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS) ?: activity.filesDir
                File(extDocs, "GAULE Scanner/$scope").apply { mkdirs() }
            }
            val destFile = File(targetDir, fileName)
            FileInputStream(sourceFile).use { input ->
                FileOutputStream(destFile).use { out ->
                    input.copyTo(out, 64 * 1024)
                }
            }
            SaveOutcome(
                success = true,
                displayPath = if (targetDir == publicDocs) displayPath else "Phone Storage/GAULE Scanner/$scope/$fileName",
                contentUri = null,
                localFilePath = destFile.absolutePath
            )
        } catch (t: Throwable) {
            SaveOutcome(false, error = t.message)
        }
    }

    @JavascriptInterface
    fun listDocumentsJson(scope: String): String {
        if (!isTrustedOrigin()) return "[]"
        return try {
            val arr = readIndexArray(scope)
            val validArr = JSONArray()
            var dirty = false
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                if (documentBackingExists(obj)) {
                    validArr.put(obj)
                } else {
                    dirty = true
                }
            }
            if (dirty) {
                writeIndexArray(scope, validArr)
            }
            validArr.toString()
        } catch (_: Throwable) {
            "[]"
        }
    }

    private fun documentBackingExists(obj: JSONObject): Boolean {
        val uriStr = obj.optString("contentUri", "")
        if (uriStr.isNotBlank()) {
            val exists = runCatching {
                activity.contentResolver.openAssetFileDescriptor(Uri.parse(uriStr), "r")?.use { true } ?: false
            }.getOrDefault(false)
            if (exists) return true
        }
        val pathStr = obj.optString("localFilePath", "")
        if (pathStr.isNotBlank() && File(pathStr).exists()) {
            return true
        }
        return false
    }

    @JavascriptInterface
    fun getStorageStatsJson(scope: String): String {
        if (!isTrustedOrigin()) {
            return JSONObject().put("count", 0).put("totalBytes", 0L).put("storageLocation", "Documents/GAULE Scanner/").toString()
        }
        return try {
            val arr = JSONArray(listDocumentsJson(scope))
            var totalBytes = 0L
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                totalBytes += obj.optLong("sizeBytes", 0L).coerceAtLeast(0L)
            }
            JSONObject()
                .put("count", arr.length())
                .put("totalBytes", totalBytes)
                .put("storageLocation", "Documents/GAULE Scanner/")
                .toString()
        } catch (_: Throwable) {
            JSONObject().put("count", 0).put("totalBytes", 0L).put("storageLocation", "Documents/GAULE Scanner/").toString()
        }
    }

    private fun resolveShareableUri(obj: JSONObject): Uri? {
        val uriStr = obj.optString("contentUri", "")
        if (uriStr.isNotBlank()) {
            val parsed = Uri.parse(uriStr)
            val readable = runCatching {
                activity.contentResolver.openAssetFileDescriptor(parsed, "r")?.use { true } ?: false
            }.getOrDefault(false)
            if (readable) return parsed
        }
        val pathStr = obj.optString("localFilePath", "")
        if (pathStr.isNotBlank()) {
            val f = File(pathStr)
            if (f.exists()) {
                return runCatching {
                    FileProvider.getUriForFile(activity, "${BuildConfig.APPLICATION_ID}.fileprovider", f)
                }.getOrNull()
            }
        }
        return null
    }

    @JavascriptInterface
    fun readDocumentBase64Chunk(scope: String, docId: String, offset: Int, length: Int): String {
        if (!isTrustedOrigin()) {
            return JSONObject().put("success", false).put("error", "Untrusted origin").toString()
        }
        val obj = findRecordById(scope, docId)
            ?: return JSONObject().put("success", false).put("error", "Document not found").toString()

        return try {
            val safeOffset = offset.coerceAtLeast(0)
            val safeLen = length.coerceIn(1024, 512 * 1024)
            val totalSize = obj.optLong("sizeBytes", 0L)

            val uriStr = obj.optString("contentUri", "")
            val pathStr = obj.optString("localFilePath", "")

            val inputStream = when {
                uriStr.isNotBlank() -> activity.contentResolver.openInputStream(Uri.parse(uriStr))
                pathStr.isNotBlank() -> FileInputStream(File(pathStr))
                else -> null
            } ?: return JSONObject().put("success", false).put("error", "File unavailable").toString()

            inputStream.use { stream ->
                var skipped = 0L
                while (skipped < safeOffset) {
                    val s = stream.skip(safeOffset - skipped)
                    if (s <= 0) {
                        if (stream.read() == -1) break
                        skipped += 1
                    } else {
                        skipped += s
                    }
                }
                val buffer = ByteArray(safeLen)
                val out = ByteArrayOutputStream()
                var remaining = safeLen
                while (remaining > 0) {
                    val read = stream.read(buffer, 0, remaining)
                    if (read <= 0) break
                    out.write(buffer, 0, read)
                    remaining -= read
                }
                val chunkBytes = out.toByteArray()
                val b64 = Base64.encodeToString(chunkBytes, Base64.NO_WRAP)
                val nextOffset = safeOffset + chunkBytes.size
                JSONObject()
                    .put("success", true)
                    .put("base64", b64)
                    .put("bytesRead", chunkBytes.size)
                    .put("totalSize", totalSize)
                    .put("eof", chunkBytes.isEmpty() || nextOffset >= totalSize)
                    .toString()
            }
        } catch (_: Throwable) {
            JSONObject().put("success", false).put("error", "Unable to read document").toString()
        }
    }

    @JavascriptInterface
    fun openDocumentNative(scope: String, docId: String): Boolean {
        if (!isTrustedOrigin()) return false
        val obj = findRecordById(scope, docId) ?: return false
        val uri = resolveShareableUri(obj) ?: return false
        val mime = obj.optString("mimeType", "application/pdf")
        return try {
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mime)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.runOnUiThread {
                runCatching {
                    activity.startActivity(Intent.createChooser(intent, obj.optString("name", "Open Document")))
                }
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun shareDocumentNative(scope: String, docId: String): Boolean {
        if (!isTrustedOrigin()) return false
        val obj = findRecordById(scope, docId) ?: return false
        val uri = resolveShareableUri(obj) ?: return false
        val mime = obj.optString("mimeType", "application/pdf")
        val title = obj.optString("name", "Shared Document")
        return try {
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, title)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.runOnUiThread {
                runCatching {
                    activity.startActivity(Intent.createChooser(intent, title))
                }
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun exportDocumentWithPicker(scope: String, docId: String): Boolean {
        if (!isTrustedOrigin()) return false
        val obj = findRecordById(scope, docId) ?: return false
        val mime = obj.optString("mimeType", "application/pdf")
        val fileName = obj.optString("fileName", "GAULE_Scan.pdf")
        val uriStr = obj.optString("contentUri", "")
        val pathStr = obj.optString("localFilePath", "")

        return try {
            val tempDir = File(activity.cacheDir, "scanner_export").apply { mkdirs() }
            val tempFile = File(tempDir, sanitizeFileName(fileName))
            val stream = when {
                uriStr.isNotBlank() -> activity.contentResolver.openInputStream(Uri.parse(uriStr))
                pathStr.isNotBlank() -> FileInputStream(File(pathStr))
                else -> null
            } ?: return false

            stream.use { input ->
                FileOutputStream(tempFile).use { out ->
                    input.copyTo(out, 64 * 1024)
                }
            }
            onRequestSafExport(tempFile, fileName, mime, docId)
            true
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun renameDocument(scope: String, docId: String, newName: String): String {
        if (!isTrustedOrigin()) {
            return JSONObject().put("success", false).put("error", "Untrusted origin").toString()
        }
        val cleanDisplay = newName.trim().take(80)
        if (cleanDisplay.isBlank()) {
            return JSONObject().put("success", false).put("error", "Invalid document name").toString()
        }
        val arr = readIndexArray(scope)
        var updatedObj: JSONObject? = null
        val nextArr = JSONArray()

        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            if (obj.optString("id") == docId) {
                val oldFileName = obj.optString("fileName", "scan.pdf")
                val ext = oldFileName.substringAfterLast('.', "pdf")
                val nextFileName = sanitizeFileName("$cleanDisplay.$ext")

                val uriStr = obj.optString("contentUri", "")
                if (uriStr.isNotBlank() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    runCatching {
                        val cv = ContentValues().apply {
                            put(MediaStore.MediaColumns.DISPLAY_NAME, nextFileName)
                        }
                        activity.contentResolver.update(Uri.parse(uriStr), cv, null, null)
                    }
                }
                val pathStr = obj.optString("localFilePath", "")
                if (pathStr.isNotBlank()) {
                    val oldF = File(pathStr)
                    if (oldF.exists()) {
                        val newF = File(oldF.parentFile, nextFileName)
                        if (oldF.renameTo(newF)) {
                            obj.put("localFilePath", newF.absolutePath)
                        }
                    }
                }
                obj.put("name", cleanDisplay)
                obj.put("fileName", nextFileName)
                obj.put("storageLocation", "Documents/GAULE Scanner/${sanitizeScope(scope)}/$nextFileName")
                obj.put("updatedAt", System.currentTimeMillis())
                updatedObj = obj
                nextArr.put(obj)
            } else {
                nextArr.put(obj)
            }
        }

        if (updatedObj == null) {
            return JSONObject().put("success", false).put("error", "Document not found").toString()
        }
        writeIndexArray(scope, nextArr)
        return JSONObject().put("success", true).put("record", updatedObj).toString()
    }

    @JavascriptInterface
    fun deleteDocument(scope: String, docId: String): Boolean {
        if (!isTrustedOrigin()) return false
        val arr = readIndexArray(scope)
        val nextArr = JSONArray()
        var found = false

        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            if (obj.optString("id") == docId) {
                found = true
                val uriStr = obj.optString("contentUri", "")
                if (uriStr.isNotBlank()) {
                    runCatching {
                        activity.contentResolver.delete(Uri.parse(uriStr), null, null)
                    }
                }
                val pathStr = obj.optString("localFilePath", "")
                if (pathStr.isNotBlank()) {
                    runCatching { File(pathStr).delete() }
                }
            } else {
                nextArr.put(obj)
            }
        }
        if (found) {
            writeIndexArray(scope, nextArr)
        }
        return found
    }

    fun getMediaStoreUriById(uri: Uri): Long = runCatching { ContentUris.parseId(uri) }.getOrDefault(-1L)
}
