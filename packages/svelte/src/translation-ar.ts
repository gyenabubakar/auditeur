import type { AuditTranslation } from './translation-types.js';

const plural = new Intl.PluralRules('ar');

export const ar: AuditTranslation = {
  direction: 'rtl',
  log: {
    filter: {
      label: 'تصفية',
      placeholder: 'actor:ada@example.com outcome:denied created:2026-03',
      remove: (term) => `إزالة ${term}`,
    },
    presets: { button: 'الأسئلة', list: 'الأسئلة المحفوظة' },
    export: { button: (format) => `تصدير ${format.toUpperCase()}`, failed: 'فشل التصدير' },
    columns: {
      occurredAt: 'الوقت',
      recordedAt: 'وقت التسجيل',
      actor: 'المنفّذ',
      action: 'الإجراء',
      description: 'ما حدث',
      outcome: 'النتيجة',
      target: 'على',
      affectedUser: 'المستخدم المتأثر',
      changes: 'التغييرات',
      country: 'الدولة',
      requestId: 'الطلب',
    },
    table: {
      label: 'سجل التدقيق',
      retry: 'إعادة المحاولة',
      failed: 'تعذّر تحميل سجل التدقيق',
      moreFailed: 'تعذّر تحميل المزيد من الإدخالات.',
    },
    outcome: { allowed: 'مسموح', denied: 'مرفوض' },
    actor: {
      anonymous: 'شخص لم يسجّل الدخول',
      impersonating: 'بصفة',
      onBehalfOf: 'نيابةً عن',
      issuedBy: 'أصدره',
      apiKey: 'مفتاح API',
    },
    hidden: { pii: 'مخفي', sensitive: 'مخفي', erased: 'محذوف' },
    empty: {
      none: 'لم يتم تسجيل أي شيء بعد.',
      noMatch: 'لا توجد إدخالات تطابق هذه التصفية.',
      clear: 'مسح التصفية',
    },
    pagination: {
      loaded: (count) => {
        switch (plural.select(count)) {
          case 'zero':
            return 'لا إدخالات';

          case 'one':
            return 'إدخال واحد';

          case 'two':
            return 'إدخالان';

          case 'few':
            return `${count} إدخالات`;

          case 'many':
            return `${count} إدخالًا`;

          default:
            return `${count} إدخال`;
        }
      },
    },
    loading: 'جارٍ تحميل سجل التدقيق',
    detail: {
      close: 'إغلاق',
      occurredAt: 'الوقت',
      recordedAt: 'وقت التسجيل',
      outcome: 'النتيجة',
      reason: 'السبب',
      actor: 'المنفّذ',
      affectedUser: 'المستخدم المتأثر',
      target: 'على',
      origin: 'من',
      request: 'الطلب',
      sameRequest: 'عرض كل ما في هذا الطلب',
      seal: 'الختم',
      sealed: (sequence, at) => `مختوم برقم #${sequence} في ${at}`,
      unsealed: 'لم يُختم بعد',
      changes: 'التغييرات',
      metadata: 'التفاصيل',
    },
    diff: { field: 'الحقل', before: 'قبل', after: 'بعد' },
  },
  streams: {
    list: {
      label: 'تدفقات السجل',
      destination: 'الوجهة',
      filter: 'الإدخالات',
      allEntries: 'كل الإدخالات',
      status: 'الحالة',
      lastDelivery: 'آخر تسليم',
      never: 'لم يحدث بعد',
      actions: 'الإجراءات',
      pause: 'إيقاف مؤقت',
      resume: 'استئناف',
      test: 'إرسال اختبار',
      testSent: 'تم تسليم الاختبار',
      remove: 'إزالة',
      confirmRemove: 'إزالة نهائية',
      empty: 'لا توجد تدفقات بعد.',
    },
    status: { active: 'قيد التسليم', paused: 'متوقف مؤقتًا', failing: 'متعثر' },
    health: {
      healthy: 'كل التدفقات تعمل على التسليم.',
      failing: (destination, failures) => {
        switch (plural.select(failures)) {
          case 'one':
            return `${destination}: محاولة فاشلة واحدة`;

          case 'two':
            return `${destination}: محاولتان فاشلتان`;

          case 'few':
            return `${destination}: ${failures} محاولات فاشلة`;

          case 'zero':
            return `${destination}: لا محاولات فاشلة`;

          default:
            return `${destination}: ${failures} محاولة فاشلة`;
        }
      },
      nextTry: 'المحاولة التالية',
    },
    create: {
      title: 'تدفق جديد',
      type: 'الوجهة',
      filter: 'الإدخالات المطابقة فقط',
      filterPlaceholder: 'كل الإدخالات، أو تصفية مثل action:member.*',
      submit: 'إنشاء التدفق',
      secretNote: 'يُحفظ مشفرًا ولا يُعرض مرة أخرى.',
    },
    destinations: {
      webhook: { label: 'Webhook', fields: { url: 'URL', secret: 'سر التوقيع' } },
      datadog: { label: 'Datadog', fields: { apiKey: 'مفتاح API', site: 'الموقع' } },
      splunk: {
        label: 'Splunk',
        fields: { url: 'HTTP Event Collector URL', token: 'الرمز', index: 'الفهرس' },
      },
      s3: {
        label: 'Amazon S3',
        fields: {
          bucket: 'الحاوية',
          region: 'المنطقة',
          accessKeyId: 'معرّف مفتاح الوصول',
          secretAccessKey: 'مفتاح الوصول السري',
          prefix: 'بادئة المفتاح',
        },
      },
      otlp: { label: 'OpenTelemetry (OTLP)', fields: { url: 'نقطة نهاية السجلات' } },
    },
  },
  filterErrors: {
    notAFilter: (token) =>
      `"${token}" ليس عامل تصفية. لا يوجد بحث بنص حر، استخدم الصيغة key:value، مثل actor:ada@example.com`,
    unknownKey: (key) => `لا يوجد عامل تصفية باسم "${key}:"`,
    noValue: (key) => `${key}: يحتاج إلى قيمة`,
    controlCharacters: (key) => `${key}: لا يمكن أن تحتوي القيم على أحرف تحكم`,
    badValue: {
      sealed: (value) => `sealed: قيمته true أو false، وليست "${value}"`,
      actor_type: (value) =>
        `actor_type: قيمته user أو api_key أو system أو agent أو impersonation أو anonymous، وليست "${value}"`,
      outcome: (value) => `outcome: قيمته allowed أو denied، وليست "${value}"`,
      country: (value) => `country: قيمته حرفان كبيران، مثل GH، وليست "${value}"`,
      action: (value) =>
        `action: قيمته إجراء مثل member.role_updated، أو فئة مثل member.*، وليست "${value}"`,
      created: (value) =>
        `created: يقبل 2026 أو 2026-03 أو 2026-03-12 أو وقتًا أو نطاقًا مثل a..b أو >=a، ولا يقبل "${value}"`,
    },
    emptyRange: () => 'created: ينتهي النطاق قبل أن يبدأ',
    unclosedQuote: 'قيمة بين علامتي اقتباس غير مغلقة',
  },
};
