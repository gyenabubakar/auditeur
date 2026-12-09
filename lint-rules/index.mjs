import { maxParams } from './max-params.mjs';
import {
  maxConsecutiveStatements,
  paddingAfterBlock,
  paddingAfterGuardClause,
  paddingAfterObjectLiteralDeclaration,
  paddingBeforeFinalReturn,
  switchCasePadding,
} from './readable-spacing.mjs';
import { singleLineTernary } from './single-line-ternary.mjs';

export default {
  meta: { name: 'auditeur' },
  rules: {
    'max-consecutive-statements': maxConsecutiveStatements,
    'max-params': maxParams,
    'padding-after-block': paddingAfterBlock,
    'padding-after-guard-clause': paddingAfterGuardClause,
    'padding-after-object-literal-declaration': paddingAfterObjectLiteralDeclaration,
    'padding-before-final-return': paddingBeforeFinalReturn,
    'single-line-ternary': singleLineTernary,
    'switch-case-padding': switchCasePadding,
  },
};
