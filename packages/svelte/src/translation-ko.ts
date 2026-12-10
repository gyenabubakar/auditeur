import type { AuditTranslation } from './translation-types.js';

export const ko: AuditTranslation = {
  log: {
    filter: {
      label: '필터',
      placeholder: 'actor:ada@example.com outcome:denied created:2026-03',
      remove: (term) => `${term} 제거`,
    },
    presets: { button: '질문', list: '저장된 질문' },
    export: {
      button: (format) => `${format.toUpperCase()} 내보내기`,
      failed: '내보내지 못했습니다',
    },
    columns: {
      occurredAt: '일시',
      recordedAt: '기록 일시',
      actor: '수행자',
      action: '작업',
      description: '내용',
      outcome: '결과',
      target: '대상',
      affectedUser: '영향받은 사용자',
      changes: '변경 사항',
      country: '국가',
      requestId: '요청',
    },
    table: {
      label: '감사 로그',
      retry: '다시 시도',
      failed: '감사 로그를 불러오지 못했습니다',
      moreFailed: '항목을 더 불러오지 못했습니다.',
    },
    outcome: { allowed: '허용됨', denied: '거부됨' },
    actor: {
      anonymous: '로그인하지 않은 사용자',
      impersonating: '대리 로그인:',
      onBehalfOf: '대행:',
      issuedBy: '발급자:',
      apiKey: 'API 키',
    },
    hidden: { pii: '숨김', sensitive: '숨김', erased: '삭제됨' },
    empty: {
      none: '아직 기록된 내용이 없습니다.',
      noMatch: '이 필터와 일치하는 항목이 없습니다.',
      clear: '필터 지우기',
    },
    pagination: {
      loaded: (count) => `항목 ${count}개`,
    },
    loading: '감사 로그를 불러오는 중입니다',
    detail: {
      close: '닫기',
      occurredAt: '일시',
      recordedAt: '기록 일시',
      outcome: '결과',
      reason: '사유',
      actor: '수행자',
      affectedUser: '영향받은 사용자',
      target: '대상',
      origin: '출처',
      request: '요청',
      sameRequest: '이 요청의 모든 항목 보기',
      seal: '봉인',
      sealed: (sequence, at) => `${at}에 #${sequence}번으로 봉인됨`,
      unsealed: '아직 봉인되지 않음',
      changes: '변경 사항',
      metadata: '세부 정보',
    },
    diff: { field: '필드', before: '변경 전', after: '변경 후' },
  },
  streams: {
    list: {
      label: '로그 스트림',
      destination: '대상',
      filter: '항목',
      allEntries: '모든 항목',
      status: '상태',
      lastDelivery: '마지막 전송',
      never: '아직 없음',
      actions: '작업',
      pause: '일시 중지',
      resume: '다시 시작',
      test: '테스트 보내기',
      testSent: '테스트를 전송했습니다',
      remove: '제거',
      confirmRemove: '영구 제거',
      empty: '스트림이 아직 없습니다.',
    },
    status: { active: '전송 중', paused: '일시 중지됨', failing: '실패 중' },
    health: {
      healthy: '모든 스트림이 전송 중입니다.',
      failing: (destination, failures) => `${destination}: ${failures}회 실패`,
      nextTry: '다음 시도',
    },
    create: {
      title: '새 스트림',
      type: '대상',
      filter: '일치하는 항목만',
      filterPlaceholder: '모든 항목 또는 action:member.* 같은 필터',
      submit: '스트림 만들기',
      secretNote: '암호화하여 저장되며 다시 표시되지 않습니다.',
    },
    destinations: {
      webhook: { label: 'Webhook', fields: { url: 'URL', secret: '서명 시크릿' } },
      datadog: { label: 'Datadog', fields: { apiKey: 'API 키', site: '사이트' } },
      splunk: {
        label: 'Splunk',
        fields: { url: 'HTTP Event Collector URL', token: '토큰', index: '인덱스' },
      },
      s3: {
        label: 'Amazon S3',
        fields: {
          bucket: '버킷',
          region: '리전',
          accessKeyId: '액세스 키 ID',
          secretAccessKey: '시크릿 액세스 키',
          prefix: '키 접두사',
        },
      },
      otlp: { label: 'OpenTelemetry (OTLP)', fields: { url: '로그 엔드포인트' } },
    },
  },
  filterErrors: {
    notAFilter: (token) =>
      `"${token}"은(는) 필터가 아닙니다. 자유 텍스트 검색은 없습니다. key:value 형식을 사용하세요. 예: actor:ada@example.com`,
    unknownKey: (key) => `"${key}:" 필터는 없습니다`,
    noValue: (key) => `${key}: 에는 값이 필요합니다`,
    controlCharacters: (key) => `${key}: 값에는 제어 문자를 넣을 수 없습니다`,
    badValue: {
      sealed: (value) =>
        `sealed: 에는 true 또는 false만 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
      actor_type: (value) =>
        `actor_type: 에는 user, api_key, system, agent, impersonation, anonymous 중 하나만 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
      outcome: (value) =>
        `outcome: 에는 allowed 또는 denied만 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
      country: (value) =>
        `country: 에는 GH처럼 대문자 두 글자를 써야 합니다. "${value}"은(는) 쓸 수 없습니다`,
      action: (value) =>
        `action: 에는 member.role_updated 같은 액션이나 member.* 같은 카테고리를 써야 합니다. "${value}"은(는) 쓸 수 없습니다`,
      created: (value) =>
        `created: 에는 2026, 2026-03, 2026-03-12, 시간, a..b 같은 범위, 또는 >=a를 쓸 수 있습니다. "${value}"은(는) 쓸 수 없습니다`,
    },
    emptyRange: () => 'created: 범위가 시작하기 전에 끝납니다',
    unclosedQuote: '따옴표로 묶은 값이 닫히지 않았습니다',
  },
};
