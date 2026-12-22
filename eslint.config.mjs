import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

// "Today" and "this month" belong to the organization's timezone. Slicing the
// UTC string of the current instant is a day (or month) behind until 9:00 JST.
const noUtcToday = {
  message: "今日・今月は @/lib/time の currentWorkDate・currentMonth で求めてください。",
  selector:
    "CallExpression[callee.property.name=/^(slice|split|substring)$/][callee.object.callee.property.name='toISOString'][callee.object.callee.object.type='NewExpression'][callee.object.callee.object.callee.name='Date'][callee.object.callee.object.arguments.length=0]",
};

export default defineConfig([
  ...nextVitals,
  globalIgnores([".next/**", "node_modules/**", "coverage/**"]),
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/__tests__/**"],
    rules: { "no-restricted-syntax": ["error", noUtcToday] },
  },
  {
    // Later entries replace the rule's options, so repeat noUtcToday here.
    // Screens must format dates through src/lib/date-format.ts so every value
    // uses the organization timezone and the same Japanese notation.
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    ignores: ["**/__tests__/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        noUtcToday,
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
