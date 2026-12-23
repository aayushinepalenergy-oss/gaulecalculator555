import securityRules from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**', 'android/**', 'node_modules/**', 'src/**', 'server.ts', '*.ts', '*.tsx'],
  },
  ...(Array.isArray(securityRules.flatRecommended)
    ? securityRules.flatRecommended
    : [
        {
          files: ['firestore.rules', 'DRAFT_firestore.rules'],
          plugins: {
            '@firebase/security-rules': securityRules,
          },
          languageOptions: {
            parser: securityRules.parser,
          },
          rules: {
            ...securityRules.configs.recommended.rules,
          },
        },
      ]),
];
