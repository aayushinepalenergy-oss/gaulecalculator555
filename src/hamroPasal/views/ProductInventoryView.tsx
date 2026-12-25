/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Food Menu & Product Inventory View — Hamro Pasal
 * Allows adding, editing, deleting, photo linking, and availability toggles.
 */

import React, { useState, useEffect } from 'react';
import {
  Plus,
  Search,
  Edit2,
  Trash2,
  Check,
  X,
  Package,
  AlertTriangle,
  ToggleLeft,
  ToggleRight,
  Utensils,
} from 'lucide-react';
import { ShopProfile, MenuItemOrProduct } from '../types';
import { pasalStorage } from '../storage/pasalStorage';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { LazyImage } from '../../components/common/LazyImage';
import { convertImageToWebP } from '../../utils/imageOptimizer';
import { useDuplicateSubmitGuard } from '../../utils/formValidation';

interface ProductInventoryViewProps {
  shop: ShopProfile;
}

export const ProductInventoryView: React.FC<ProductInventoryViewProps> = ({ shop }) => {
  const [products, setProducts] = useState<MenuItemOrProduct[]>(pasalStorage.getProducts(shop.id));
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Add / Edit Modal state
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingProduct, setEditingProduct] = useState<MenuItemOrProduct | null>(null);

  // Form Fields
  const [name, setName] = useState<string>('');
  const [category, setCategory] = useState<string>('Khana');
  const [priceStr, setPriceStr] = useState<string>('');
  const [costPriceStr, setCostPriceStr] = useState<string>('');
  const [unit, setUnit] = useState<string>('plate');
  const [stockQtyStr, setStockQtyStr] = useState<string>('99');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [isAvailable, setIsAvailable] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteProductTarget, setDeleteProductTarget] = useState<MenuItemOrProduct | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(20);
  const { isSubmitting: isSavingProduct, runGuarded: runGuardedSaveProduct } = useDuplicateSubmitGuard();

  useEffect(() => {
    const unsub = pasalStorage.subscribe(() => {
      setProducts(pasalStorage.getProducts(shop.id));
    });
    return unsub;
  }, [shop.id]);

  useEffect(() => {
    setVisibleCount(20);
  }, [selectedCategory, searchQuery]);

  const categories = ['All', ...Array.from(new Set(products.map((p) => p.category)))];

  const filteredProducts = products.filter((p) => {
    const matchesCat = selectedCategory === 'All' || p.category === selectedCategory;
    const matchesQ =
      !searchQuery.trim() ||
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.category.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesQ;
  });
  const paginatedProducts = filteredProducts.slice(0, visibleCount);

  const handleOpenAddModal = () => {
    playTapSound();
    setEditingProduct(null);
    setName('');
    setCategory(shop.businessType === 'hotel_restaurant' ? 'Khana' : 'General');
    setPriceStr('');
    setCostPriceStr('');
    setUnit(shop.businessType === 'hotel_restaurant' ? 'plate' : 'pcs');
    setStockQtyStr('99');
    setImageUrl('');
    setDescription('');
    setIsAvailable(true);
    setError(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (prod: MenuItemOrProduct) => {
    playTapSound();
    setEditingProduct(prod);
    setName(prod.name);
    setCategory(prod.category);
    setPriceStr(prod.price.toString());
    setCostPriceStr(prod.costPrice ? prod.costPrice.toString() : '');
    setUnit(prod.unit || 'plate');
    setStockQtyStr(prod.stockQty.toString());
    setImageUrl(prod.imageUrl || '');
    setDescription(prod.description || '');
    setIsAvailable(prod.isAvailable);
    setError(null);
    setIsModalOpen(true);
  };

  const handleToggleAvailability = (prod: MenuItemOrProduct, e: React.MouseEvent) => {
    e.stopPropagation();
    playTapSound();
    pasalStorage.saveProduct({
      ...prod,
      isAvailable: !prod.isAvailable,
      updatedAt: Date.now(),
    });
  };

  const handleDeleteProduct = (productId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    playTapSound();
    const target = products.find((p) => p.id === productId) || null;
    if (target) {
      setDeleteProductTarget(target);
    }
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingProduct) return;
    if (!name.trim()) {
      setError('कृपया परिकार वा सामानको नाम लेख्नुहोस्');
      return;
    }
    const price = parseFloat(priceStr);
    if (isNaN(price) || price < 0) {
      setError('कृपया मान्य मूल्य प्रविष्ट गर्नुहोस्');
      return;
    }

    void runGuardedSaveProduct(() => {
      const costPrice = parseFloat(costPriceStr) || Math.round(price * 0.6);
      const stockQty = parseInt(stockQtyStr, 10) || 99;

      const toSave: MenuItemOrProduct = {
        id: editingProduct ? editingProduct.id : 'item_' + Date.now(),
        shopId: shop.id,
        name: name.trim(),
        category: category.trim() || 'General',
        price,
        costPrice,
        unit: unit.trim() || 'pcs',
        stockQty,
        imageUrl: imageUrl.trim() || undefined,
        description: description.trim() || undefined,
        isAvailable,
        createdAt: editingProduct ? editingProduct.createdAt : Date.now(),
        updatedAt: Date.now(),
      };

      pasalStorage.saveProduct(toSave);
      playSuccessSound();
      setIsModalOpen(false);
    });
  };

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* Top Action Header */}
      <div className="bg-white dark:bg-[#111B2E] p-4 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-3">
        <div>
          <h2 className="font-black text-sm text-[#172B4D] dark:text-[#EFF4FB] leading-tight">
            {shop.businessType === 'hotel_restaurant' ? 'खाना मेनु व्यवस्थापन (Menu)' : 'सामान स्टक व्यवस्थापन (Catalog)'}
          </h2>
          <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] font-medium tabular-nums">कुल परिकार/सामान: {products.length}</p>
        </div>

        <button
          onClick={handleOpenAddModal}
          className="min-h-[40px] py-2 px-4 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-extrabold text-xs transition flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>+ नयाँ थप्नुहोस्</span>
        </button>
      </div>

      {/* Search & Category Filter */}
      <div className="bg-white dark:bg-[#111B2E] p-3.5 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[#667085] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="नाम वा श्रेणीबाट खोज्नुहोस्..."
            className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl py-2 pl-9 pr-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] placeholder-[#667085] dark:placeholder-[#94A3B8] focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => {
                playTapSound();
                setSelectedCategory(cat);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                selectedCategory === cat
                  ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                  : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E] border border-[#E4EAF2] dark:border-[#22314F]'
              }`}
            >
              {cat === 'All' ? 'सबै (All)' : cat}
            </button>
          ))}
        </div>
      </div>

      {/* Products & Food List */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {paginatedProducts.map((p) => (
          <div
            key={p.id}
            className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-14 h-14 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] overflow-hidden flex items-center justify-center flex-shrink-0 border border-[#E4EAF2] dark:border-[#22314F]">
                {p.imageUrl ? (
                  <LazyImage src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-2xl">🍲</span>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="font-extrabold text-xs text-[#172B4D] dark:text-[#EFF4FB] truncate">{p.name}</p>
                  <span
                    className={`text-[9px] font-black px-1.5 py-0.5 rounded-md ${
                      p.isAvailable
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                        : 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300'
                    }`}
                  >
                    {p.isAvailable ? 'उपलब्ध' : 'सकियो'}
                  </span>
                </div>
                <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">{p.category} • प्रति {p.unit}</p>
                <p className="text-xs font-black text-[#155EEF] dark:text-[#93C5FD] mt-0.5 tabular-nums">
                  रु {p.price} <span className="text-[10px] font-normal text-[#667085] dark:text-[#94A3B8]">(लागत: रु {p.costPrice})</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-shrink-0">
              {/* Toggle Availability Button */}
              <button
                onClick={(e) => handleToggleAvailability(p, e)}
                title={p.isAvailable ? 'Mark as Unavailable' : 'Mark as Available'}
                className="p-1.5 rounded-xl text-[#667085] dark:text-[#94A3B8] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] transition cursor-pointer"
              >
                {p.isAvailable ? (
                  <ToggleRight className="w-6 h-6 text-[#155EEF] dark:text-[#3B82F6]" />
                ) : (
                  <ToggleLeft className="w-6 h-6 text-[#667085] dark:text-[#94A3B8]" />
                )}
              </button>

              <button
                onClick={() => handleOpenEditModal(p)}
                className="p-1.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E] text-[#667085] dark:text-[#94A3B8] hover:text-[#155EEF] dark:hover:text-[#93C5FD] transition cursor-pointer"
              >
                <Edit2 className="w-4 h-4" />
              </button>

              <button
                onClick={(e) => handleDeleteProduct(p.id, e)}
                className="p-1.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[#667085] dark:text-[#94A3B8] hover:text-rose-700 dark:hover:text-rose-400 transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {filteredProducts.length > visibleCount && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              setVisibleCount((prev) => prev + 20);
            }}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-white dark:bg-[#111B2E] border border-[#D5DFEE] dark:border-[#293A5C] text-xs font-extrabold text-[#155EEF] dark:text-[#93C5FD] hover:bg-[#EFF4FF] dark:hover:bg-[#17243D] transition cursor-pointer"
          >
            थप हेर्नुहोस् ({filteredProducts.length - visibleCount} बाँकी)
          </button>
        </div>
      )}

      {/* Add / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60">
          <div className="w-full max-w-md bg-white dark:bg-[#111B2E] rounded-2xl shadow-lg overflow-hidden border border-[#E4EAF2] dark:border-[#22314F]">
            <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-4 border-b border-[#0E2654] dark:border-[#1E325C] flex items-center justify-between">
              <h3 className="font-extrabold text-sm">
                {editingProduct ? 'परिकार सम्पादन (Edit Item)' : 'नयाँ परिकार थप्नुहोस् (Add Item)'}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-4 space-y-3 text-xs text-[#172B4D] dark:text-[#EFF4FB] max-h-[80vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                  परिकार वा सामानको नाम <span className="text-rose-600 dark:text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError(null);
                  }}
                  placeholder="उदा: Buff Momo / Chicken Khana"
                  className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">श्रेणी (Category)</label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Momo, Khana, Drinks..."
                    className="w-full min-h-[38px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">इकाई (Unit)</label>
                  <input
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="plate, bottle, pcs, kg"
                    className="w-full min-h-[38px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                    बिक्री मूल्य (Selling Price NPR) <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <input
                    type="number"
                    value={priceStr}
                    onChange={(e) => {
                      setPriceStr(e.target.value);
                      setError(null);
                    }}
                    placeholder="250"
                    className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs font-black text-[#155EEF] dark:text-[#93C5FD] tabular-nums outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">लागत मूल्य (Cost Price)</label>
                  <input
                    type="number"
                    value={costPriceStr}
                    onChange={(e) => setCostPriceStr(e.target.value)}
                    placeholder="150"
                    className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs text-[#172B4D] dark:text-[#EFF4FB] tabular-nums outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">फोटो (Local Photo - Optional)</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    const result = await convertImageToWebP(file, {
                      maxWidth: 800,
                      maxHeight: 800,
                      quality: 0.82,
                    });
                    if (result.dataUri) {
                      setImageUrl(result.dataUri);
                    }
                  }}
                  className="w-full min-h-[38px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">विवरण (Description)</label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="खानाको सामग्री र स्वाद विवरण..."
                  rows={2}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                />
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F]">
                <span className="font-bold text-xs text-[#172B4D] dark:text-[#EFF4FB]">हाल बिक्रीको लागि उपलब्ध छ?</span>
                <input
                  type="checkbox"
                  checked={isAvailable}
                  onChange={(e) => setIsAvailable(e.target.checked)}
                  className="w-5 h-5 accent-[#155EEF] rounded cursor-pointer"
                />
              </div>

              {error && <p className="text-xs font-bold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-2 rounded-xl">{error}</p>}

              <div className="pt-2 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isSavingProduct}
                  className="flex-1 min-h-[42px] py-2.5 px-4 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-extrabold text-xs transition cursor-pointer disabled:opacity-60"
                >
                  सुरक्षित गर्नुहोस् (Save)
                </button>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="min-h-[42px] py-2.5 px-4 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
                >
                  रद्द
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteProductTarget)}
        language="ne"
        title="परिकार हटाउने?"
        message={
          deleteProductTarget
            ? `के तपाईं "${deleteProductTarget.name}" हटाउन निश्चित हुनुहुन्छ?`
            : ''
        }
        confirmLabel="हटाउनुहोस्"
        cancelLabel="रद्द गर्नुहोस्"
        destructive={true}
        onCancel={() => setDeleteProductTarget(null)}
        onConfirm={() => {
          if (!deleteProductTarget) return;
          playTapSound();
          pasalStorage.deleteProduct(shop.id, deleteProductTarget.id);
          setDeleteProductTarget(null);
        }}
      />
    </div>
  );
};
