import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  globalIgnores([".next/**", "node_modules/**", "coverage/**"]),
  {
    // Screens must format dates through src/lib/date-format.ts so every value
    // uses the organization timezone and the same Japanese notation.
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    ignores: ["**/__tests__/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          message: "日時は @/lib/date-format の関数で表示してください。",
          selector: "CallExpression[callee.property.name=/^toLocale(Date|Time)String$/]",
        },
        {
          message: "日時は @/lib/date-format の関数で表示してください。",
          selector:
            "CallExpression[callee.property.name='toLocaleString'][callee.object.type='NewExpression'][callee.object.callee.name='Date']",
        },
        {
          message: "日時は @/lib/date-format の関数で表示してください。",
          selector:
            "NewExpression[callee.object.name='Intl'][callee.property.name='DateTimeFormat']",
        },
      ],
    },
  },
]);
