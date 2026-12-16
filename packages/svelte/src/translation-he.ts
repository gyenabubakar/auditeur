import { FILTER_ERROR_TEXTS } from 'auditeur/filter';
import type { AuditTranslation } from './translation-types.js';

const plural = new Intl.PluralRules('he');

export const he: AuditTranslation = {
  direction: 'rtl',
  log: {
    filter: {
      label: 'סינון',
      placeholder: 'actor:ada@example.com outcome:denied created:2026-03',
      remove: (term) => `הסרת ${term}`,
    },
    presets: { button: 'שאלות', list: 'שאלות שמורות' },
    export: { button: (format) => `ייצוא ${format.toUpperCase()}`, failed: 'הייצוא נכשל' },
    columns: {
      occurredAt: 'מתי',
      recordedAt: 'זמן הרישום',
      actor: 'מי',
      action: 'פעולה',
      description: 'מה קרה',
      outcome: 'תוצאה',
      target: 'על',
      affectedUser: 'משתמש מושפע',
      changes: 'שינויים',
      country: 'מדינה',
      requestId: 'בקשה',
    },
    table: {
      label: 'יומן ביקורת',
      retry: 'ניסיון חוזר',
      failed: 'לא ניתן היה לטעון את יומן הביקורת',
      moreFailed: 'לא ניתן היה לטעון רשומות נוספות.',
    },
    outcome: { allowed: 'מותר', denied: 'נדחה' },
    actor: {
      anonymous: 'מי שלא התחבר',
      impersonating: 'בתור',
      onBehalfOf: 'בשם',
      issuedBy: 'הונפק על ידי',
      apiKey: 'מפתח API',
    },
    hidden: { pii: 'מוסתר', sensitive: 'מוסתר', erased: 'נמחק' },
    empty: {
      none: 'עדיין לא נרשם דבר.',
      noMatch: 'אין רשומות שמתאימות לסינון הזה.',
      clear: 'ניקוי הסינון',
    },
    pagination: {
      loaded: (count) => {
        switch (plural.select(count)) {
          case 'one':
            return 'רשומה אחת';

          case 'two':
            return 'שתי רשומות';

          default:
            return `${count} רשומות`;
        }
      },
    },
    loading: 'טוען את יומן הביקורת',
    detail: {
      close: 'סגירה',
      occurredAt: 'מתי',
      recordedAt: 'זמן הרישום',
      outcome: 'תוצאה',
      reason: 'סיבה',
      actor: 'מי',
      affectedUser: 'משתמש מושפע',
      target: 'על',
      origin: 'מאת',
      request: 'בקשה',
      sameRequest: 'הצגת כל מה שבבקשה הזו',
      seal: 'חותמת',
      sealed: (sequence, at) => `נחתם כ-#${sequence} ב-${at}`,
      unsealed: 'עדיין לא נחתם',
      changes: 'שינויים',
      metadata: 'פרטים',
    },
    diff: { field: 'שדה', before: 'לפני', after: 'אחרי' },
  },
  streams: {
    list: {
      label: 'זרמי יומן',
      destination: 'יעד',
      filter: 'רשומות',
      allEntries: 'כל הרשומות',
      status: 'סטטוס',
      lastDelivery: 'מסירה אחרונה',
      never: 'עדיין לא',
      actions: 'פעולות',
      pause: 'השהיה',
      resume: 'המשך',
      test: 'שליחת בדיקה',
      testSent: 'הבדיקה נמסרה',
      remove: 'הסרה',
      confirmRemove: 'הסרה סופית',
      empty: 'אין זרמים עדיין.',
    },
    status: { active: 'מוסר', paused: 'מושהה', failing: 'נכשל' },
    health: {
      healthy: 'כל הזרמים מוסרים.',
      paused: 'זרמים מושהים אינם מוסרים.',
      failing: (destination, failures) => {
        switch (plural.select(failures)) {
          case 'one':
            return `${destination}: ניסיון כושל אחד`;

          case 'two':
            return `${destination}: שני ניסיונות כושלים`;

          default:
            return `${destination}: ${failures} ניסיונות כושלים`;
        }
      },
      nextTry: 'הניסיון הבא',
    },
    create: {
      title: 'זרם חדש',
      type: 'יעד',
      filter: 'רק רשומות שמתאימות ל',
      filterPlaceholder: 'כל הרשומות, או סינון כמו action:member.*',
      submit: 'יצירת זרם',
      secretNote: 'נשמר מוצפן ולא יוצג שוב.',
    },
    destinations: {
      webhook: { label: 'Webhook', fields: { url: 'URL', secret: 'סוד חתימה' } },
      datadog: { label: 'Datadog', fields: { apiKey: 'מפתח API', site: 'אתר' } },
      splunk: {
        label: 'Splunk',
        fields: { url: 'HTTP Event Collector URL', token: 'טוקן', index: 'אינדקס' },
      },
      s3: {
        label: 'Amazon S3',
        fields: {
          bucket: 'באקט',
          region: 'אזור',
          accessKeyId: 'מזהה מפתח גישה',
          secretAccessKey: 'מפתח גישה סודי',
          prefix: 'תחילית מפתח',
        },
      },
      otlp: { label: 'OpenTelemetry (OTLP)', fields: { url: 'נקודת קצה ללוגים' } },
    },
  },
  filterErrors: FILTER_ERROR_TEXTS.he,
};
