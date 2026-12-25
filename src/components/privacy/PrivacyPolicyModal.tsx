import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  Mail,
  Globe,
  Languages,
} from 'lucide-react';
import { Language } from '../../types';
import { playTapSound } from '../../utils/audio';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  language?: Language;
}

type PolicyLang = 'hi' | 'en';

interface PolicySection {
  titleEn: string;
  titleHi: string;
  introEn?: string;
  introHi?: string;
  subsections?: Array<{
    headingEn: string;
    headingHi: string;
    bulletsEn: string[];
    bulletsHi: string[];
  }>;
  paragraphsEn?: string[];
  paragraphsHi?: string[];
  bulletsEn?: string[];
  bulletsHi?: string[];
  footerNoteEn?: string[];
  footerNoteHi?: string[];
}

const PRIVACY_SECTIONS: PolicySection[] = [
  {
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
    titleEn: '2. Information We Collect',
    titleHi: '2. हम कौन सी जानकारी एकत्र करते हैं',
    introEn:
      'Depending on the features you use, GAULE Calculator may collect or store the following information.',
    introHi:
      'आप जिन सुविधाओं का उपयोग करते हैं, उनके आधार पर GAULE Calculator निम्नलिखित जानकारी एकत्र या संग्रहीत कर सकता है।',
    subsections: [
      {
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
    titleEn: '6. User Feedback and Support System',
    titleHi: '6. उपयोगकर्ता फ़ीडबैक और सहायता प्रणाली',
    introEn:
      'GAULE Calculator provides a Help & Feedback feature through which users can report problems. When you submit feedback:',
    introHi:
      'GAULE Calculator एक Help & Feedback सुविधा प्रदान करता है जिससे उपयोगकर्ता समस्याओं की रिपोर्ट कर सकते हैं। जब आप फ़ीडबैक सबमिट करते हैं:',
    bulletsEn: [
      'A unique support ticket ID may be generated.',
      'Your complaint may appear in the authorized Super Admin Panel.',
      'The authorized Super Admin may review your complaint and reply.',
      'Replies and follow-up messages may be stored as part of the support conversation.',
      'The ticket status may be updated as the problem is handled.',
    ],
    bulletsHi: [
      'एक अद्वितीय सपोर्ट टिकट आईडी (Ticket ID) बनाई जा सकती है।',
      'आपकी शिकायत अधिकृत Super Admin Panel में दिखाई दे सकती है।',
      'अधिकृत Super Admin आपकी शिकायत की समीक्षा कर सकता है और उत्तर दे सकता है।',
      'उत्तर और फॉलो-अप संदेश सहायता बातचीत के हिस्से के रूप में सहेजे जा सकते हैं।',
      'समस्या के समाधान के अनुसार टिकट की स्थिति अपडेट की जा सकती है।',
    ],
    footerNoteEn: ['Your private feedback is not publicly visible to other users.'],
    footerNoteHi: ['आपका निजी फ़ीडबैक अन्य उपयोगकर्ताओं को सार्वजनिक रूप से दिखाई नहीं देता है।'],
  },
  {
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

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  language = 'en',
}) => {
  const [policyLang, setPolicyLang] = useState<PolicyLang>(language === 'en' ? 'en' : 'hi');

  useEffect(() => {
    if (isOpen) {
      setPolicyLang(language === 'en' ? 'en' : 'hi');
    }
  }, [isOpen, language]);

  if (!isOpen) return null;

  const isHi = policyLang === 'hi';

  return (
    <div className="fixed inset-0 z-[80] bg-black/60 flex justify-center items-stretch animate-in fade-in duration-200 overflow-hidden">
      <div className="w-full max-w-md h-full bg-[#F7F9FC] dark:bg-[#0B1220] flex flex-col justify-between shadow-2xl relative select-none font-sans overflow-hidden border-x border-[#E4EAF2] dark:border-[#22314F]">
        {/* Top Navy Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white py-3 px-4 border-b border-[#0E2654] dark:border-[#1E325C] flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onClose();
                }}
                className="p-2 -ml-1.5 text-white hover:bg-white/10 rounded-xl transition cursor-pointer shrink-0"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h2 className="text-base font-bold tracking-tight text-white leading-tight truncate">
                  {isHi ? 'गोपनीयता नीति' : 'Privacy Policy'}
                </h2>
                <p className="text-[11px] text-[#93C5FD] font-medium leading-tight">
                  GAULE Calculator
                </p>
              </div>
            </div>

            {/* Hindi / English Language Switcher */}
            <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setPolicyLang('hi');
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  isHi ? 'bg-white text-[#12316B]' : 'text-white/85 hover:text-white'
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setPolicyLang('en');
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  !isHi ? 'bg-white text-[#12316B]' : 'text-white/85 hover:text-white'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>

        {/* Content Body (Focus Target) */}
        <div
          className="px-4 py-4 space-y-4 flex-1 overflow-y-auto select-text text-[#172B4D] dark:text-[#EFF4FB]"
          data-no-translate="true"
        >
          {/* Shield Hero & Policy Title */}
          <div className="text-center pt-1 pb-1">
            <div className="w-14 h-14 mx-auto mb-2 rounded-2xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] flex items-center justify-center">
              <ShieldCheck className="w-8 h-8 text-[#155EEF] dark:text-[#93C5FD]" />
            </div>

            <h3 className="text-lg font-extrabold text-[#172B4D] dark:text-[#EFF4FB] tracking-tight">
              {isHi
                ? 'GAULE Calculator – गोपनीयता नीति'
                : 'GAULE Calculator – Privacy Policy'}
            </h3>
            <p className="text-xs text-[#155EEF] dark:text-[#93C5FD] font-bold inline-flex items-center gap-1 mt-0.5">
              <Languages className="w-3.5 h-3.5" />
              <span>
                {isHi
                  ? 'अंतिम अपडेट: 25 दिसंबर 2026'
                  : 'Last Updated: December 25, 2026'}
              </span>
            </p>
          </div>

          {/* Official Policy Metadata Card */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[11px] text-[#667085] dark:text-[#94A3B8] space-y-1.5 font-medium">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{isHi ? 'ऐप का नाम:' : 'App Name:'}</span>
              <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">GAULE Calculator</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">
                {isHi ? 'डेवलपर / ऐप निर्माता:' : 'Developer / App Creator:'}
              </span>
              <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                RAJAN KUMAR THAKUR
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1">
                <Globe className="w-3 h-3" />
                <span>{isHi ? 'आधिकारिक वेबसाइट:' : 'Official Website:'}</span>
              </span>
              <a
                href="https://gaulecalculator.com"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#155EEF] dark:text-[#93C5FD] hover:underline truncate"
              >
                https://gaulecalculator.com
              </a>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1">
                <Mail className="w-3 h-3" />
                <span>{isHi ? 'संपर्क ईमेल:' : 'Contact Email:'}</span>
              </span>
              <a
                href="mailto:gaulecalculator@gmail.com"
                className="font-bold text-[#155EEF] dark:text-[#93C5FD] hover:underline truncate"
              >
                gaulecalculator@gmail.com
              </a>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{isHi ? 'अंतिम अपडेट:' : 'Last Updated:'}</span>
              <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                {isHi ? '25 दिसंबर 2026' : 'December 25, 2026'}
              </span>
            </div>
          </div>

          {/* All 15 Policy Sections */}
          <div className="space-y-3">
            {PRIVACY_SECTIONS.map((sec) => {
              const title = isHi ? sec.titleHi : sec.titleEn;
              const intro = isHi ? sec.introHi : sec.introEn;
              const paragraphs = isHi ? sec.paragraphsHi : sec.paragraphsEn;
              const bullets = isHi ? sec.bulletsHi : sec.bulletsEn;
              const footerNotes = isHi ? sec.footerNoteHi : sec.footerNoteEn;

              return (
                <section
                  key={sec.titleEn}
                  className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-2 text-[11px] text-[#475467] dark:text-[#CBD5E1] leading-relaxed font-medium"
                >
                  <h4 className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">
                    {title}
                  </h4>

                  {intro && <p>{intro}</p>}

                  {paragraphs?.map((para, idx) => (
                    <p key={idx}>{para}</p>
                  ))}

                  {bullets && bullets.length > 0 && (
                    <ul className="list-disc pl-4 space-y-1">
                      {bullets.map((b, idx) => (
                        <li key={idx}>{b}</li>
                      ))}
                    </ul>
                  )}

                  {sec.subsections?.map((sub) => (
                    <div key={sub.headingEn} className="pt-1 space-y-1">
                      <h5 className="text-[11px] font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                        {isHi ? sub.headingHi : sub.headingEn}
                      </h5>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {(isHi ? sub.bulletsHi : sub.bulletsEn).map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}

                  {footerNotes?.map((note, idx) => (
                    <p key={idx} className="text-[#667085] dark:text-[#94A3B8]">
                      {note}
                    </p>
                  ))}
                </section>
              );
            })}
          </div>

          {/* Brand Footer Card */}
          <div className="p-4 rounded-2xl bg-[#12316B] dark:bg-[#0F1B33] text-white text-center space-y-1 border border-[#0E2654] dark:border-[#1E325C]">
            <h5 className="text-sm font-extrabold tracking-wide">GAULE Calculator</h5>
            <p className="text-[11px] text-[#DBEAFE] font-semibold">
              One App. Multiple Tools. Smarter Hisab.
            </p>
            <p className="text-[11px] text-[#93C5FD] font-medium">
              Your Daily Hisab, Your Digital Partner.
            </p>
          </div>
        </div>

        {/* Footer with Last Updated Date */}
        <div className="p-3.5 text-center border-t border-[#E4EAF2] dark:border-[#22314F] flex-shrink-0 bg-white dark:bg-[#111B2E]">
          <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">
            {isHi
              ? 'अंतिम अपडेट: 25 दिसंबर 2026 • GAULE Calculator'
              : 'Last Updated: December 25, 2026 • GAULE Calculator'}
          </p>
        </div>
      </div>
    </div>
  );
};
