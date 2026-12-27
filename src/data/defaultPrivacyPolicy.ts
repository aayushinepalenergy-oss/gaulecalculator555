/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Default Editable Privacy Policy Dataset & Normalizer
 */

import type { PrivacyPolicyConfig, PrivacyPolicySectionConfig } from '../types';

export const DEFAULT_PRIVACY_SECTIONS: PrivacyPolicySectionConfig[] = [
  {
    id: 'sec_1_intro',
    titleEn: '1. Introduction',
    titleHi: '1. परिचय',
    paragraphsEn: [
      'Welcome to GAULE Calculator. We respect your privacy and are committed to protecting your personal information, calculation records, and digital business records.',
      'This Privacy Policy explains how GAULE Calculator collects, uses, stores, protects, and deletes your information.',
      'By using GAULE Calculator, you acknowledge this Privacy Policy.',
    ],
    paragraphsHi: [
      'GAULE Calculator में आपका स्वागत है। हम आपकी गोपनीयता का सम्मान करते हैं और आपकी व्यक्तिगत जानकारी, गणना रिकॉर्ड और डिजिटल व्यवसाय रिकॉर्ड की सुरक्षा के लिए प्रतिबद्ध हैं।',
      'यह गोपनीयता नीति बताती है कि GAULE Calculator आपकी जानकारी को कैसे एकत्र, उपयोग, संग्रहीत, सुरक्षित और हटाता है।',
      'GAULE Calculator का उपयोग करके आप इस गोपनीयता नीति को स्वीकार करते हैं।',
    ],
  },
  {
    id: 'sec_2_collect',
    titleEn: '2. Information We Collect',
    titleHi: '2. हम कौन सी जानकारी एकत्र करते हैं',
    introEn:
      'Depending on the features you use, GAULE Calculator may collect or store the following information.',
    introHi:
      'आप जिन सुविधाओं का उपयोग करते हैं, उनके आधार पर GAULE Calculator निम्नलिखित जानकारी एकत्र या संग्रहीत कर सकता है।',
    subsections: [
      {
        id: 'sub_2_a',
        headingEn: 'A. Account Information',
        headingHi: 'A. खाता जानकारी (Account Information)',
        bulletsEn: [
          'Name and email address when you sign in using your Google Account.',
          'Account identification and authentication information.',
          'Profile information that you voluntarily provide.',
        ],
        bulletsHi: [
          'जब आप अपने Google खाते से साइन इन करते हैं, तो नाम और ईमेल पता।',
          'खाता पहचान और प्रमाणीकरण (Authentication) जानकारी।',
          'प्रोफ़ाइल जानकारी जो आप स्वेच्छा से प्रदान करते हैं।',
        ],
      },
      {
        id: 'sub_2_b',
        headingEn: 'B. User Records',
        headingHi: 'B. उपयोगकर्ता रिकॉर्ड (User Records)',
        bulletsEn: [
          'Milk and dairy management records.',
          'Shop, sales, and purchase records.',
          'Credit, debit, and payment records.',
          'Interest calculations and financial records.',
          'Tractor rental and booking records.',
          'Invoices, PDFs, and reports.',
          'Other calculation records that you save in the application.',
        ],
        bulletsHi: [
          'दूध और डेयरी प्रबंधन रिकॉर्ड।',
          'दुकान, बिक्री और खरीद रिकॉर्ड।',
          'उधार, जमा (Credit/Debit) और भुगतान रिकॉर्ड।',
          'ब्याज गणना और वित्तीय रिकॉर्ड।',
          'ट्रैक्टर किराया और बुकिंग रिकॉर्ड।',
          'इनवॉइस, PDF और रिपोर्ट।',
          'अन्य गणना रिकॉर्ड जो आप एप्लिकेशन में सेव करते हैं।',
        ],
      },
      {
        id: 'sub_2_c',
        headingEn: 'C. Device and Technical Information',
        headingHi: 'C. डिवाइस और तकनीकी जानकारी',
        bulletsEn: [
          'Application version.',
          'Device model and operating system information where necessary.',
          'Technical errors and crash reports, if enabled.',
        ],
        bulletsHi: [
          'एप्लिकेशन संस्करण (App version)।',
          'आवश्यकतानुसार डिवाइस मॉडल और ऑपरेटिंग सिस्टम जानकारी।',
          'तकनीकी त्रुटियाँ और क्रैश रिपोर्ट (यदि सक्षम हों)।',
        ],
      },
      {
        id: 'sub_2_d',
        headingEn: 'D. Feedback Information',
        headingHi: 'D. फ़ीडबैक जानकारी (Feedback Information)',
        bulletsEn: [
          'Problem category.',
          'Problem title and description.',
          'Optional screenshots.',
          'Unique support ticket ID.',
          'Application version and necessary technical information.',
          'Feedback submission date and time.',
        ],
        bulletsHi: [
          'समस्या की श्रेणी (Problem category)।',
          'समस्या का शीर्षक और विस्तृत विवरण।',
          'वैकल्पिक स्क्रीनशॉट।',
          'अद्वितीय सपोर्ट टिकट आईडी (Ticket ID)।',
          'एप्लिकेशन संस्करण और आवश्यक तकनीकी जानकारी।',
          'फ़ीडबैक सबमिशन की तिथि और समय।',
        ],
      },
    ],
  },
  {
    id: 'sec_3_offline',
    titleEn: '3. Offline Data Storage',
    titleHi: '3. ऑफलाइन डेटा स्टोरेज',
    introEn: 'GAULE Calculator is designed with an offline-first approach.',
    introHi: 'GAULE Calculator को ऑफलाइन-फर्स्ट दृष्टिकोण के साथ डिज़ाइन किया गया है।',
    bulletsEn: [
      'Your records may be stored locally on your device.',
      'Supported features may work without an internet connection.',
      'When an internet connection becomes available, eligible data may synchronize with your Google Account.',
      'Guest users may also use supported offline features.',
    ],
    bulletsHi: [
      'आपके रिकॉर्ड आपके डिवाइस पर स्थानीय रूप से (Locally) संग्रहीत किए जा सकते हैं।',
      'समर्थित सुविधाएँ इंटरनेट कनेक्शन के बिना भी काम कर सकती हैं।',
      'इंटरनेट कनेक्शन उपलब्ध होने पर, योग्य डेटा आपके Google खाते के साथ सिंक्रनाइज़ हो सकता है।',
      'अतिथि उपयोगकर्ता (Guest users) भी समर्थित ऑफलाइन सुविधाओं का उपयोग कर सकते हैं।',
    ],
    footerNoteEn: [
      'Local data may be affected if your device is lost, damaged, reset, or the application data is deleted.',
      'Users should maintain appropriate backups of important records.',
    ],
    footerNoteHi: [
      'यदि आपका डिवाइस खो जाता है, खराब हो जाता है, रीसेट हो जाता है, या ऐप का डेटा हटाया जाता है, तो स्थानीय डेटा प्रभावित हो सकता है।',
      'उपयोगकर्ताओं को महत्वपूर्ण रिकॉर्ड का उचित बैकअप बनाए रखना चाहिए।',
    ],
  },
  {
    id: 'sec_4_firebase',
    titleEn: '4. Google Account and Firebase Services',
    titleHi: '4. Google खाता और Firebase सेवाएँ',
    introEn:
      'GAULE Calculator may use Firebase Authentication for Google Account sign-in. The following Firebase services may be used:',
    introHi:
      'GAULE Calculator Google खाता साइन-इन के लिए Firebase Authentication का उपयोग कर सकता है। निम्नलिखित Firebase सेवाओं का उपयोग किया जा सकता है:',
    bulletsEn: [
      'Firebase Authentication',
      'Cloud Firestore',
      'Firebase Storage',
      'Firebase Cloud Functions',
      'Firebase Cloud Messaging',
    ],
    bulletsHi: [
      'Firebase Authentication',
      'Cloud Firestore',
      'Firebase Storage',
      'Firebase Cloud Functions',
      'Firebase Cloud Messaging',
    ],
    footerNoteEn: [
      'These services may support account authentication, cloud synchronization, file storage, and notifications.',
      'Cloud records are associated with the relevant user account and protected through applicable security rules.',
    ],
    footerNoteHi: [
      'ये सेवाएँ खाता प्रमाणीकरण, क्लाउड सिंक्रनाइज़ेशन, फ़ाइल स्टोरेज और नोटिफिकेशन में सहायता करती हैं।',
      'क्लाउड रिकॉर्ड संबंधित उपयोगकर्ता खाते से जुड़े होते हैं और लागू सुरक्षा नियमों (Security Rules) द्वारा सुरक्षित रहते हैं।',
    ],
  },
  {
    id: 'sec_5_usage',
    titleEn: '5. How We Use Your Information',
    titleHi: '5. हम आपकी जानकारी का उपयोग कैसे करते हैं',
    introEn: 'We may use collected information for the following purposes:',
    introHi: 'हम एकत्र की गई जानकारी का उपयोग निम्नलिखित उद्देश्यों के लिए कर सकते हैं:',
    bulletsEn: [
      'To provide application features and services.',
      'To store and manage your calculation records.',
      'To provide cloud backup and synchronization.',
      'To generate invoices, PDFs, and reports.',
      'To identify and fix technical problems.',
      'To respond to user feedback and support requests.',
      'To improve application performance and security.',
    ],
    bulletsHi: [
      'एप्लिकेशन की सुविधाएँ और सेवाएँ प्रदान करने के लिए।',
      'आपके गणना रिकॉर्ड संग्रहीत और प्रबंधित करने के लिए।',
      'क्लाउड बैकअप और सिंक्रनाइज़ेशन प्रदान करने के लिए।',
      'इनवॉइस, PDF और रिपोर्ट तैयार करने के लिए।',
      'तकनीकी समस्याओं की पहचान करने और उन्हें ठीक करने के लिए।',
      'उपयोगकर्ता फ़ीडबैक और सहायता अनुरोधों का उत्तर देने के लिए।',
      'एप्लिकेशन के प्रदर्शन और सुरक्षा को बेहतर बनाने के लिए।',
    ],
    footerNoteEn: ['We use information for relevant and legitimate operational purposes.'],
    footerNoteHi: ['हम जानकारी का उपयोग प्रासंगिक और वैध परिचालन उद्देश्यों के लिए करते हैं।'],
  },
  {
    id: 'sec_6_feedback',
    titleEn: '6. User Feedback and Support System',
    titleHi: '6. उपयोगकर्ता फ़ीडबैक और सहायता प्रणाली',
    introEn:
      'GAULE Calculator provides a Help & Feedback feature through which users can report problems. When you submit feedback:',
    introHi:
      'GAULE Calculator एक Help & Feedback सुविधा प्रदान करता है जिससे उपयोगकर्ता समस्याओं की रिपोर्ट कर सकते हैं। जब आप फ़ीडबैक सबमिट करते हैं:',
    bulletsEn: [
      'A unique support ticket ID may be generated.',
      'Your complaint may appear in the authorized Admin Panel.',
      'The authorized Admin may review your complaint and reply.',
      'Replies and follow-up messages may be stored as part of the support conversation.',
      'The ticket status may be updated as the problem is handled.',
    ],
    bulletsHi: [
      'एक अद्वितीय सपोर्ट टिकट आईडी (Ticket ID) बनाई जा सकती है।',
      'आपकी शिकायत अधिकृत Admin Panel में दिखाई दे सकती है।',
      'अधिकृत Admin आपकी शिकायत की समीक्षा कर सकता है और उत्तर दे सकता है।',
      'उत्तर और फॉलो-अप संदेश सहायता बातचीत के हिस्से के रूप में सहेजे जा सकते हैं।',
      'समस्या के समाधान के अनुसार टिकट की स्थिति अपडेट की जा सकती है।',
    ],
    footerNoteEn: ['Your private feedback is not publicly visible to other users.'],
    footerNoteHi: ['आपका निजी फ़ीडबैक अन्य उपयोगकर्ताओं को सार्वजनिक रूप से दिखाई नहीं देता है।'],
  },
  {
    id: 'sec_7_security',
    titleEn: '7. Data Security',
    titleHi: '7. डेटा सुरक्षा',
    introEn: 'We take reasonable technical measures to protect your information, including:',
    introHi: 'हम आपकी जानकारी की सुरक्षा के लिए उचित तकनीकी उपाय अपनाते हैं, जिनमें शामिल हैं:',
    bulletsEn: [
      'Firebase Authentication.',
      'UID-based user data isolation.',
      'Firebase Security Rules.',
      'Secure cloud storage configurations.',
      'Server-side administrator authorization.',
      'Secure data transmission where supported.',
      'Protection against unauthorized access.',
    ],
    bulletsHi: [
      'Firebase Authentication।',
      'UID-आधारित उपयोगकर्ता डेटा अलगाव (Isolation)।',
      'Firebase Security Rules।',
      'सुरक्षित क्लाउड स्टोरेज कॉन्फ़िगरेशन।',
      'सर्वर-साइड एडमिनिस्ट्रेटर प्राधिकरण (Server-side Authorization)।',
      'जहाँ समर्थित हो, सुरक्षित डेटा ट्रांसमिशन।',
      'अनधिकृत पहुँच से सुरक्षा।',
    ],
    footerNoteEn: ['However, no internet-based service can guarantee absolute security.'],
    footerNoteHi: ['हालांकि, कोई भी इंटरनेट-आधारित सेवा पूर्ण सुरक्षा की गारंटी नहीं दे सकती।'],
  },
  {
    id: 'sec_8_sharing',
    titleEn: '8. Data Sharing',
    titleHi: '8. डेटा साझाकरण (Data Sharing)',
    paragraphsEn: [
      'We do not sell your personal information.',
      'We do not intentionally share your private information with unauthorized parties for advertising or unrelated commercial purposes.',
    ],
    paragraphsHi: [
      'हम आपकी व्यक्तिगत जानकारी नहीं बेचते हैं।',
      'हम विज्ञापन या असंबंधित व्यावसायिक उद्देश्यों के लिए अनधिकृत पक्षों के साथ जानबूझकर आपकी निजी जानकारी साझा नहीं करते हैं।',
    ],
    introEn: 'Information may be processed or disclosed in the following circumstances:',
    introHi: 'निम्नलिखित परिस्थितियों में जानकारी को संसाधित या प्रकट किया जा सकता है:',
    bulletsEn: [
      'Through Firebase and other services required to operate the application.',
      'With your consent.',
      'When required by applicable law.',
      'When reasonably necessary to protect application security or prevent misuse.',
    ],
    bulletsHi: [
      'एप्लिकेशन को संचालित करने के लिए आवश्यक Firebase और अन्य सेवाओं के माध्यम से।',
      'आपकी सहमति से।',
      'जब लागू कानून द्वारा आवश्यक हो।',
      'जब एप्लिकेशन की सुरक्षा की रक्षा करने या दुरुपयोग को रोकने के लिए उचित रूप से आवश्यक हो।',
    ],
    footerNoteEn: [
      'Third-party providers, including Google and Firebase, have their own privacy policies and terms.',
    ],
    footerNoteHi: [
      'Google और Firebase सहित तृतीय-पक्ष प्रदाताओं की अपनी गोपनीयता नीतियाँ और शर्तें हैं।',
    ],
  },
  {
    id: 'sec_9_cloud',
    titleEn: '9. Cloud Synchronization and Backup',
    titleHi: '9. क्लाउड सिंक्रनाइज़ेशन और बैकअप',
    introEn: 'If you sign in using your Google Account and cloud synchronization is enabled:',
    introHi: 'यदि आप अपने Google खाते से साइन इन करते हैं और क्लाउड सिंक्रनाइज़ेशन सक्षम है:',
    bulletsEn: [
      'Eligible application data may be synchronized to the cloud.',
      'Synchronization requires an internet connection.',
      'The application will display "Synced to Cloud" only after actual server confirmation.',
      'Failed synchronization should display an appropriate error status.',
      'Available cloud data may be restored when you sign in using the same account on another device.',
    ],
    bulletsHi: [
      'योग्य एप्लिकेशन डेटा क्लाउड पर सिंक्रनाइज़ किया जा सकता है।',
      'सिंक्रनाइज़ेशन के लिए इंटरनेट कनेक्शन आवश्यक है।',
      'वास्तविक सर्वर पुष्टि के बाद ही एप्लिकेशन "Synced to Cloud" दिखाएगा।',
      'सिंक्रनाइज़ेशन विफल होने पर उपयुक्त त्रुटि स्थिति दिखाई जाएगी।',
      'दूसरे डिवाइस पर उसी खाते से साइन इन करने पर उपलब्ध क्लाउड डेटा पुनर्स्थापित (Restore) किया जा सकता है।',
    ],
    footerNoteEn: [
      'Cloud backup and restoration depend on actual service availability and successful synchronization.',
    ],
    footerNoteHi: [
      'क्लाउड बैकअप और पुनर्स्थापना वास्तविक सेवा उपलब्धता और सफल सिंक्रनाइज़ेशन पर निर्भर करते हैं।',
    ],
  },
  {
    id: 'sec_10_deletion',
    titleEn: '10. Data Retention and Deletion',
    titleHi: '10. डेटा प्रतिधारण और विलोपन (Data Deletion)',
    introEn:
      'You may request deletion of your application data through the available data deletion features. Where the Delete My Data feature is implemented:',
    introHi:
      'आप उपलब्ध डेटा विलोपन सुविधाओं के माध्यम से अपने एप्लिकेशन डेटा को हटाने का अनुरोध कर सकते हैं। जहाँ Delete My Data सुविधा लागू है:',
    bulletsEn: [
      "Deletion of the relevant account's application records may be initiated.",
      'Associated Firestore records and Storage files may be deleted.',
      'The application should display the actual deletion status.',
      "Other users' data must remain unaffected.",
    ],
    bulletsHi: [
      'संबंधित खाते के एप्लिकेशन रिकॉर्ड को हटाने की प्रक्रिया शुरू की जा सकती है।',
      'संबंधित Firestore रिकॉर्ड और Storage फ़ाइलें हटाई जा सकती हैं।',
      'एप्लिकेशन को वास्तविक विलोपन स्थिति प्रदर्शित करनी चाहिए।',
      'अन्य उपयोगकर्ताओं का डेटा अप्रभावित रहना चाहिए।',
    ],
    footerNoteEn: [
      'Certain limited technical, security, or legally required records may be retained where applicable law permits or requires it.',
      'Deleting application data does not automatically delete your Google Account.',
    ],
    footerNoteHi: [
      'जहाँ लागू कानून अनुमति देता है या आवश्यकता होती है, वहाँ कुछ सीमित तकनीकी, सुरक्षा या कानूनी रूप से आवश्यक रिकॉर्ड रखे जा सकते हैं।',
      'एप्लिकेशन डेटा हटाने से आपका Google खाता स्वतः नहीं हटता है।',
    ],
  },
  {
    id: 'sec_11_third_party',
    titleEn: '11. Third-Party Services',
    titleHi: '11. तृतीय-पक्ष सेवाएँ (Third-Party Services)',
    introEn: 'GAULE Calculator may use the following third-party services:',
    introHi: 'GAULE Calculator निम्नलिखित तृतीय-पक्ष सेवाओं का उपयोग कर सकता है:',
    bulletsEn: [
      'Google Sign-In.',
      'Firebase.',
      'Google Play Services.',
      'Google AdMob, if advertising features are enabled.',
      'Other necessary technical services that may be introduced in the future.',
    ],
    bulletsHi: [
      'Google Sign-In।',
      'Firebase।',
      'Google Play Services।',
      'Google AdMob, यदि विज्ञापन सुविधाएँ सक्षम हों।',
      'अन्य आवश्यक तकनीकी सेवाएँ जो भविष्य में जोड़ी जा सकती हैं।',
    ],
    footerNoteEn: [
      'Each third-party service operates under its own privacy policy and terms.',
    ],
    footerNoteHi: [
      'प्रत्येक तृतीय-पक्ष सेवा अपनी स्वयं की गोपनीयता नीति और शर्तों के अधीन संचालित होती है।',
    ],
  },
  {
    id: 'sec_12_children',
    titleEn: "12. Children's Privacy",
    titleHi: '12. बच्चों की गोपनीयता',
    paragraphsEn: [
      'GAULE Calculator does not intend to knowingly collect unnecessary personal information from children.',
      'If we become aware that information has been collected inappropriately, we will take reasonable corrective action.',
    ],
    paragraphsHi: [
      'GAULE Calculator का उद्देश्य जानबूझकर बच्चों से अनावश्यक व्यक्तिगत जानकारी एकत्र करना नहीं है।',
      'यदि हमें पता चलता है कि जानकारी अनुचित तरीके से एकत्र की गई है, तो हम उचित सुधारात्मक कार्रवाई करेंगे।',
    ],
  },
  {
    id: 'sec_13_rights',
    titleEn: '13. Your Privacy Rights',
    titleHi: '13. आपके गोपनीयता अधिकार',
    introEn:
      'Depending on applicable law and available application features, you may have the right to:',
    introHi:
      'लागू कानून और उपलब्ध एप्लिकेशन सुविधाओं के आधार पर, आपको निम्नलिखित अधिकार प्राप्त हो सकते हैं:',
    bulletsEn: [
      'Request information about your personal data.',
      'Update available profile information.',
      'View your submitted feedback and support responses.',
      'Request deletion of your application data.',
      'Control available account and cloud synchronization features.',
    ],
    bulletsHi: [
      'अपने व्यक्तिगत डेटा के बारे में जानकारी का अनुरोध करना।',
      'उपलब्ध प्रोफ़ाइल जानकारी को अपडेट करना।',
      'अपने सबमिट किए गए फ़ीडबैक और सहायता उत्तर देखना।',
      'अपने एप्लिकेशन डेटा को हटाने का अनुरोध करना।',
      'उपलब्ध खाता और क्लाउड सिंक्रनाइज़ेशन सुविधाओं को नियंत्रित करना।',
    ],
  },
  {
    id: 'sec_14_changes',
    titleEn: '14. Changes to This Privacy Policy',
    titleHi: '14. इस गोपनीयता नीति में परिवर्तन',
    paragraphsEn: [
      'We may update this Privacy Policy from time to time.',
      'Any changes will be published on this page, and the Last Updated date will be revised accordingly.',
      'Users should review this page periodically.',
    ],
    paragraphsHi: [
      'हम समय-समय पर इस गोपनीयता नीति को अपडेट कर सकते हैं।',
      'कोई भी बदलाव इस पृष्ठ पर प्रकाशित किया जाएगा, और अंतिम अपडेट (Last Updated) तिथि को तदनुसार संशोधित किया जाएगा।',
      'उपयोगकर्ताओं को समय-समय पर इस पृष्ठ की समीक्षा करनी चाहिए।',
    ],
  },
  {
    id: 'sec_15_contact',
    titleEn: '15. Contact Us',
    titleHi: '15. हमसे संपर्क करें',
    paragraphsEn: [
      'If you have questions, concerns, or requests regarding this Privacy Policy or your personal information, please contact us:',
    ],
    paragraphsHi: [
      'यदि आपके पास इस गोपनीयता नीति या आपकी व्यक्तिगत जानकारी से संबंधित कोई प्रश्न, चिंता या अनुरोध है, तो कृपया हमसे संपर्क करें:',
    ],
    bulletsEn: [
      'Developer / App Creator: RAJAN KUMAR THAKUR',
      'Application: GAULE Calculator',
      'Email: gaulecalculator@gmail.com',
      'Official Website: https://gaulecalculator.com',
    ],
    bulletsHi: [
      'डेवलपर / ऐप निर्माता: RAJAN KUMAR THAKUR',
      'एप्लिकेशन: GAULE Calculator',
      'ईमेल: gaulecalculator@gmail.com',
      'आधिकारिक वेबसाइट: https://gaulecalculator.com',
    ],
  },
];

export const DEFAULT_PRIVACY_POLICY: PrivacyPolicyConfig = {
  titleEn: 'GAULE Calculator – Privacy Policy',
  titleHi: 'GAULE Calculator – गोपनीयता नीति',
  appName: 'GAULE Calculator',
  developerName: 'RAJAN KUMAR THAKUR',
  officialWebsite: 'https://gaulecalculator.com',
  contactEmail: 'gaulecalculator@gmail.com',
  contactPhone: '',
  lastUpdatedEn: 'December 25, 2026',
  lastUpdatedHi: '25 दिसंबर 2026',
  brandTagline: 'One App. Multiple Tools. Smarter Hisab.',
  brandSubtitle: 'Your Daily Hisab, Your Digital Partner.',
  sections: DEFAULT_PRIVACY_SECTIONS,
  updatedAt: 0,
  updatedBy: 'system',
};

export function normalizePrivacyPolicyConfig(
  raw?: Partial<PrivacyPolicyConfig> | null
): PrivacyPolicyConfig {
  const base: PrivacyPolicyConfig = JSON.parse(JSON.stringify(DEFAULT_PRIVACY_POLICY));
  if (!raw || typeof raw !== 'object') return base;

  const cleanStr = (val: unknown, fallback: string, maxLen = 500): string => {
    if (typeof val !== 'string') return fallback;
    const trimmed = val.trim();
    return trimmed ? trimmed.slice(0, maxLen) : fallback;
  };

  const normalizeStrList = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return [];
    return arr
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item.length > 0)
      .slice(0, 60);
  };

  const normalizedSections: PrivacyPolicySectionConfig[] = Array.isArray(raw.sections)
    ? raw.sections
        .filter((s): s is PrivacyPolicySectionConfig => Boolean(s && typeof s === 'object'))
        .slice(0, 40)
        .map((s, idx) => ({
          id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `sec_${idx + 1}`,
          titleEn: cleanStr(s.titleEn, `Section ${idx + 1}`, 240),
          titleHi: cleanStr(s.titleHi, s.titleEn || `अनुभाग ${idx + 1}`, 240),
          introEn: typeof s.introEn === 'string' ? s.introEn.trim() : '',
          introHi: typeof s.introHi === 'string' ? s.introHi.trim() : '',
          paragraphsEn: normalizeStrList(s.paragraphsEn),
          paragraphsHi: normalizeStrList(s.paragraphsHi),
          bulletsEn: normalizeStrList(s.bulletsEn),
          bulletsHi: normalizeStrList(s.bulletsHi),
          footerNoteEn: normalizeStrList(s.footerNoteEn),
          footerNoteHi: normalizeStrList(s.footerNoteHi),
          subsections: Array.isArray(s.subsections)
            ? s.subsections
                .filter((sub) => Boolean(sub && typeof sub === 'object'))
                .slice(0, 15)
                .map((sub, sIdx) => ({
                  id:
                    typeof sub.id === 'string' && sub.id.trim()
                      ? sub.id.trim()
                      : `sub_${idx + 1}_${sIdx + 1}`,
                  headingEn: cleanStr(sub.headingEn, `Subsection ${sIdx + 1}`, 200),
                  headingHi: cleanStr(sub.headingHi, sub.headingEn || `उप-अनुभाग ${sIdx + 1}`, 200),
                  bulletsEn: normalizeStrList(sub.bulletsEn),
                  bulletsHi: normalizeStrList(sub.bulletsHi),
                }))
            : [],
        }))
    : base.sections;

  return {
    titleEn: cleanStr(raw.titleEn, base.titleEn, 200),
    titleHi: cleanStr(raw.titleHi, base.titleHi, 200),
    appName: cleanStr(raw.appName, base.appName, 120),
    developerName: cleanStr(raw.developerName, base.developerName, 120),
    officialWebsite: cleanStr(raw.officialWebsite, base.officialWebsite, 240),
    contactEmail: cleanStr(raw.contactEmail, base.contactEmail, 160),
    contactPhone: typeof raw.contactPhone === 'string' ? raw.contactPhone.trim().slice(0, 40) : '',
    lastUpdatedEn: cleanStr(raw.lastUpdatedEn, base.lastUpdatedEn, 80),
    lastUpdatedHi: cleanStr(raw.lastUpdatedHi, base.lastUpdatedHi, 80),
    brandTagline: cleanStr(raw.brandTagline, base.brandTagline, 200),
    brandSubtitle: cleanStr(raw.brandSubtitle, base.brandSubtitle, 200),
    sections: normalizedSections.length > 0 ? normalizedSections : base.sections,
    updatedAt: Number(raw.updatedAt) || 0,
    updatedBy: typeof raw.updatedBy === 'string' && raw.updatedBy ? raw.updatedBy : 'system',
  };
}
