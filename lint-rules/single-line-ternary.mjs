export const singleLineTernary = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Allow a ternary only when it fits on one line.' },
    schema: [],
    messages: {
      multiline: 'This ternary spans more than one line. Use if/else instead.',
    },
  },
  create(context) {
    return {
      ConditionalExpression(node) {
        if (node.loc.start.line === node.loc.end.line) return;

        context.report({ node, messageId: 'multiline' });
      },
    };
  },
};
