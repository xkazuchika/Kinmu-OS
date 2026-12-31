import { readFile } from "node:fs/promises";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { formatDayOfMonth, formatWorkDate, formatYearMonth } from "../src/lib/date-format";

const owner = {
  email: process.env.E2E_OWNER_EMAIL ?? "owner.ui-test@example.com",
  password: process.env.E2E_OWNER_PASSWORD ?? "OwnerUiTest-2026!",
};
const runId = `${Date.now().toString(36)}-${process.pid}`;
const employee = {
  email: `employee.ui-test+${runId}@example.com`,
  employeeNumber: `E2E-${runId}`,
  password: "EmployeeUiTest-2026!",
};
const hrAdmin = {
  email: "hr.ui-test@example.com",
  password: "HrUiTest-2026!",
};
const approver = {
  email: "approver.ui-test@example.com",
  password: "ApproverUiTest-2026!",
};
/** Joined last week, forgot 退勤 yesterday, and leaves in the last tests. */
const leaver = {
  email: `leaver.ui-test+${runId}@example.com`,
  employeeNumber: `L-${runId}`,
  name: `退職 予定子 ${runId}`,
  password: "LeaverUiTest-2026!",
};
let loginSequence = 10;

/** The organization's date, counted from today. */
function organizationDate(offset = 0) {
  return new Date(Date.now() + (9 + offset * 24) * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const fitsViewport = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function activate(request: APIRequestContext, setupUrl: string, password: string) {
  const token = setupUrl.split("/").at(-1);
  const response = await request.post("/api/activate", { data: { password, token } });
  expect(response.ok()).toBe(true);
}

async function prepareAccounts(request: APIRequestContext) {
  const setup = await request.post("/api/setup", {
    data: {
      organizationName: "UI検証株式会社",
      ownerEmail: owner.email,
      ownerName: "管理 太郎",
      timezone: "Asia/Tokyo",
    },
  });

  if (setup.status() === 201) {
    const body = (await setup.json()) as { setupUrl: string };
    await activate(request, body.setupUrl, owner.password);
  } else {
    const login = await request.post("/api/auth/login", {
      data: { email: owner.email, password: owner.password },
    });
    expect(login.ok()).toBe(true);
  }

  async function ensureUser(
    account: { email: string; password: string },
    displayName: string,
    role: "approver" | "hr_admin" | "employee",
  ) {
    const usersResponse = await request.get("/api/users");
    expect(usersResponse.ok()).toBe(true);
    const { users } = (await usersResponse.json()) as { users: Array<{ email: string }> };
    if (users.some((user) => user.email === account.email)) return;
    const created = await request.post("/api/users", {
      data: { displayName, email: account.email, role },
    });
    expect(created.status()).toBe(201);
    const body = (await created.json()) as { setupUrl: string };
    await activate(request, body.setupUrl, account.password);
    const login = await request.post("/api/auth/login", {
      data: { email: owner.email, password: owner.password },
    });
    expect(login.ok()).toBe(true);
  }

  await ensureUser(hrAdmin, "労務 管理子", "hr_admin");
  await ensureUser(approver, "承認 担当子", "approver");
  await ensureUser(employee, "従業員 花子", "employee");

  const usersResponse = await request.get("/api/users");
  const { users } = (await usersResponse.json()) as {
    users: Array<{ email: string; id: string }>;
  };
  const employeeUser = users.find((user) => user.email === employee.email);
  expect(employeeUser).toBeTruthy();

  const departmentsResponse = await request.get("/api/departments");
  expect(departmentsResponse.ok()).toBe(true);
  let { departments } = (await departmentsResponse.json()) as {
    departments: Array<{ code: string; id: string }>;
  };
  if (!departments.some((department) => department.code === "UI-TEST")) {
    const created = await request.post("/api/departments", {
      data: { code: "UI-TEST", name: "UI検証部" },
    });
    expect(created.status()).toBe(201);
    departments = [
      ...departments,
      ((await created.json()) as { department: { code: string; id: string } }).department,
    ];
  }
  const department = departments.find((item) => item.code === "UI-TEST");
  expect(department).toBeTruthy();

  const employeesResponse = await request.get("/api/employees");
  expect(employeesResponse.ok()).toBe(true);
  let { employees } = (await employeesResponse.json()) as {
    employees: Array<{ employeeNumber: string; id: string }>;
  };
  if (!employees.some((record) => record.employeeNumber === employee.employeeNumber)) {
    const created = await request.post("/api/employees", {
      data: {
        contactEmail: employee.email,
        departmentId: department!.id,
        displayName: "従業員 花子",
        employeeNumber: employee.employeeNumber,
        employmentType: "full_time",
        familyName: "従業員",
        givenName: "花子",
        // Some tests correct and close months of 2024 and 2025.
        joinedOn: "2024-01-01",
        status: "active",
      },
    });
    expect(created.status()).toBe(201);
    employees = [
      ...employees,
      ((await created.json()) as { employee: { employeeNumber: string; id: string } }).employee,
    ];
  }
  const employeeRecord = employees.find(
    (record) => record.employeeNumber === employee.employeeNumber,
  );
  const linked = await request.patch(`/api/employees/${employeeRecord!.id}`, {
    data: {
      contactEmail: employee.email,
      departmentEffectiveOn: "2026-07-15",
      departmentId: department!.id,
      displayName: "従業員 花子",
      employmentType: "full_time",
      familyName: "従業員",
      givenName: "花子",
      phoneNumber: "",
      userId: employeeUser!.id,
    },
  });
  expect(linked.ok()).toBe(true);

  const rulesResponse = await request.get("/api/work-rules");
  expect(rulesResponse.ok()).toBe(true);
  const { rules } = (await rulesResponse.json()) as {
    rules: Array<{ employeeId: string | null; name: string }>;
  };
  if (!rules.some((rule) => rule.name === "標準勤務" && !rule.employeeId)) {
    const created = await request.post("/api/work-rules", {
      data: {
        dailyStandardMinutes: 480,
        effectiveFrom: "2026-01-01",
        name: "標準勤務",
        scheduledBreakMinutes: 60,
        scheduledEndTime: "18:00",
        scheduledStartTime: "09:00",
      },
    });
    expect(created.status()).toBe(201);
  }
}

async function login(page: Page, email: string, password: string) {
  loginSequence += 1;
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `192.0.2.${loginSequence}` });
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(/\/$/);
}

function collectConsoleProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) {
      const source = message.location().url;
      problems.push(`${message.type()}: ${message.text()}${source ? ` (${source})` : ""}`);
    }
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

test.beforeAll(async ({ request }) => {
  await prepareAccounts(request);
});

test("public landing introduces the product and leads to login", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/");

  await expect(
    page.getByRole("heading", { level: 1, name: "勤怠と労務を、 すっきりひとつに。" }),
  ).toBeVisible();
  await expect(page.getByLabel("Kinmu-OSの管理画面プレビュー")).toBeVisible();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-root-after-desktop.png" });

  await page.setViewportSize({ height: 720, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-root-after-mobile.png" });

  await page.getByRole("link", { name: "ログイン" }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "おかえりなさい" })).toBeVisible();
  expect(consoleProblems).toEqual([]);
});

test("authentication shell is polished and responsive", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/login");

  await expect(page.getByRole("heading", { level: 1, name: "おかえりなさい" })).toBeVisible();
  await expect(page.getByText("勤怠と労務を、")).toBeVisible();
  await expect(page.getByLabel("メールアドレス")).toBeFocused();
  await page.getByLabel("メールアドレス").fill("design-check@example.com");
  await page.getByLabel("パスワード").fill("DesignCheck-2026!");
  await expect(page.getByRole("button", { name: "ログイン" })).toBeEnabled();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-login-after-desktop.png" });

  await page.setViewportSize({ height: 720, width: 320 });
  await expect(page.locator(".auth-mobile-brand").getByText("KINMU-OS")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-login-after-mobile.png" });
  expect(consoleProblems).toEqual([]);
});

test("desktop user management shell and confirmation are accessible", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, owner.email, owner.password);
  await page.goto("/settings/users");

  await expect(page).toHaveTitle("Kinmu-OS");
  await expect(page.getByRole("heading", { level: 1, name: "利用者管理" })).toBeVisible();
  await expect(page.getByRole("link", { name: "利用者管理" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "一覧を更新" }).click();
  const employeeRow = page.getByRole("row").filter({ hasText: employee.email });
  await employeeRow.getByRole("button", { name: "無効化" }).click();
  const dialog = page.getByRole("alertdialog", { name: "利用者を無効化" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "キャンセル" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("nextjs-portal")).toHaveCount(0);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-os-desktop.png" });
  expect(consoleProblems).toEqual([]);
});

test("guided navigation preserves context and protects unfinished forms", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 1058, width: 1488 });
  await login(page, owner.email, owner.password);

  await expect(page.getByRole("navigation", { name: "メインメニュー" })).toBeVisible();
  await expect(page.locator(".workflow-progress").first()).toBeVisible();
  // Only one "次にやること" even while setup and the month are both unfinished.
  await expect(page.locator(".workflow-progress__next")).toHaveCount(1);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v07-admin-home-desktop.png" });
  await page.goto("/attendance?month=2026-07");
  await expect(page.getByText("対象月の勤務実績を確認し").first()).toBeVisible();
  await expect(page.getByText("勤怠一覧を読み込んでいます")).toBeHidden();
  expect(
    await page.getByRole("table", { name: "勤怠一覧" }).getByRole("row").count(),
  ).toBeLessThanOrEqual(51);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v07-attendance-desktop.png" });

  await page.goto("/attendance?month=2026-07&status=open");
  await expect(page.getByRole("link", { name: "この画面の使い方" })).toBeVisible();

  await page.getByRole("link", { name: "この画面の使い方" }).click();
  await expect(page).toHaveURL(/\/guide\/monthly-closing\?returnTo=/);
  await expect(page.getByRole("link", { name: /元の画面へ戻る/ })).toBeVisible();
  await page.getByRole("link", { name: /元の画面へ戻る/ }).click();
  await expect(page).toHaveURL(/\/attendance\?month=2026-07&status=open$/);

  await page.goto("/attendance/rules");
  await expect(page.getByRole("heading", { level: 1, name: "勤務ルール" })).toBeVisible();
  const nameField = page.getByLabel("ルール名");
  const startField = page.getByLabel("所定開始");
  await expect(nameField).toBeVisible();
  await nameField.fill(`未保存ルール-${runId}`);
  const [nameBox, startBox] = await Promise.all([
    nameField.boundingBox(),
    startField.boundingBox(),
  ]);
  expect(nameBox!.height).toBeGreaterThanOrEqual(44);
  expect(startBox!.height).toBeGreaterThanOrEqual(44);
  expect(nameBox!.width).toBeGreaterThan(startBox!.width);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v07-work-rule-desktop.png" });

  await page.getByRole("button", { name: "日々の勤怠" }).click();
  await page.getByRole("link", { name: "勤怠状況" }).click();
  const unsavedDialog = page.getByRole("alertdialog", { name: "未保存の変更があります" });
  await expect(unsavedDialog).toBeVisible();
  await unsavedDialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(nameField).toHaveValue(`未保存ルール-${runId}`);
  await page.getByRole("link", { name: "勤怠状況" }).click();
  await unsavedDialog.getByRole("button", { name: "変更を破棄して移動" }).click();
  await expect(page).toHaveURL(/\/attendance(?:\?month=\d{4}-\d{2})?$/);

  await page.setViewportSize({ height: 844, width: 320 });
  await page.getByRole("button", { name: "すべて" }).click();
  const drawer = page.getByRole("dialog", { name: "すべてのメニュー" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("button", { name: /閉じる/ })).toBeFocused();
  await page.screenshot({ fullPage: false, path: "/tmp/kinmu-v07-menu-mobile.png" });
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(consoleProblems).toEqual([]);
});

test("major management screens keep their purpose and fit narrow viewports", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await login(page, owner.email, owner.password);
  await page.setViewportSize({ height: 844, width: 320 });

  const routes = [
    "/",
    "/employees",
    "/employees/departments",
    "/employees/import",
    "/settings/users",
    "/settings/approval-delegations",
    "/settings/approval-routes",
    "/attendance",
    "/attendance/rules",
    "/attendance/corrections",
    "/approvals",
    "/approvals/proxy",
    "/calendar",
    "/leave/manage",
    "/leave/reviews",
    "/overtime/settings",
    "/overtime/reviews",
    "/reports",
    "/reports/attendance-sheets",
    "/audit",
    "/payroll-exports",
    "/payroll-exports/profiles",
    "/payroll-exports/inspect",
    "/payroll-exports/runs",
    "/notifications",
    "/profile",
    "/guide",
    "/about",
  ];

  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator("main h1").first(), route).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      route,
    ).toBe(true);
    await expect(page.locator("nextjs-portal"), route).toHaveCount(0);
  }

  await page.setViewportSize({ height: 900, width: 768 });
  for (const route of ["/attendance", "/employees", "/overtime/settings", "/guide"]) {
    await page.goto(route);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      route,
    ).toBe(true);
  }
  expect(consoleProblems).toEqual([]);
});

test("employee home and records work at 320 CSS pixels", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 720, width: 320 });
  await login(page, employee.email, employee.password);

  await expect(page.getByRole("heading", { level: 1, name: "今日の勤怠" })).toBeVisible();
  if (await page.getByRole("button", { name: "休憩を終了" }).isVisible()) {
    await page.getByRole("button", { name: "休憩を終了" }).click();
  }
  if (await page.getByRole("button", { name: "退勤する" }).isVisible()) {
    await page.getByRole("button", { name: "退勤する" }).click();
  }
  await expect(page.getByRole("button", { name: "出勤する" })).toBeVisible();
  // The screen purpose is shown once, under the page title, not again in the top bar.
  await expect(page.getByText("現在の状態を確認し、次の打刻を記録します。")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: false, path: "/tmp/kinmu-os-mobile-home.png" });

  await page.getByRole("button", { name: "出勤する" }).click();
  await expect(page.getByRole("button", { name: "休憩を開始" })).toBeVisible();
  await page.getByRole("button", { name: "休憩を開始" }).click();
  await expect(page.getByRole("button", { name: "休憩を終了" })).toBeVisible();

  let rejectedOnce = false;
  await page.route("**/api/attendance/me", async (route) => {
    if (route.request().method() === "POST" && !rejectedOnce) {
      rejectedOnce = true;
      await route.fulfill({
        body: JSON.stringify({ error: "通信を確認して、もう一度お試しください。" }),
        contentType: "application/json",
        status: 422,
      });
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "休憩を終了" }).click();
  await expect(page.getByText("通信を確認して、もう一度お試しください。")).toBeVisible();
  await page.unroute("**/api/attendance/me");
  await page.getByRole("button", { name: "休憩を終了" }).click();
  await page.getByRole("button", { name: "退勤する" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "退勤済み" })).toBeVisible();
  // Today's punches read like a time card, in the order they happened.
  await expect(page.locator('dl[aria-label="今日のタイムカード"]')).toBeVisible();
  const punchLabels = await page
    .locator('dl[aria-label="今日のタイムカード"] dt')
    .allTextContents();
  expect(punchLabels.slice(-4)).toEqual(["出勤", "休憩の開始", "休憩の終了", "退勤"]);
  for (const value of await page
    .locator('dl[aria-label="今日のタイムカード"] dd time')
    .allTextContents()) {
    expect(value).toMatch(/^\d{1,2}:\d{2}$/);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await page.getByRole("link", { name: "勤務実績", exact: true }).click();
  await expect(page).toHaveURL(/\/attendance\/me$/);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("heading", { level: 1, name: "勤務実績" })).toBeVisible();
  await expect(page.getByLabel("表示する月")).toBeVisible();
  const workDate = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const attendanceDay = page
    .locator(".attendance-day-list article")
    .filter({ has: page.getByText(formatWorkDate(workDate), { exact: true }) });
  await attendanceDay.getByRole("button", { name: "修正を申請" }).click();
  const secondPunch = await page.getByLabel("2件目の時刻").inputValue();
  const [secondHour, secondMinute] = secondPunch.slice(11, 16).split(":").map(Number);
  const earlierMinute = Math.max(0, secondHour * 60 + secondMinute - 1);
  const earlierTime = `${String(Math.floor(earlierMinute / 60)).padStart(2, "0")}:${String(earlierMinute % 60).padStart(2, "0")}`;
  await page.getByLabel("1件目の時刻").fill(`${workDate}T${earlierTime}`);
  await page.getByLabel("修正理由").fill("出勤時刻を入力し直すため");
  await expect(page.getByText("変更", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-correction-mobile-edit.png" });
  await page.getByRole("button", { name: "この内容で申請" }).click();
  await expect(page.getByText("勤怠修正を申請しました。")).toBeVisible();
  await page.getByRole("button", { name: "申請を取り消す" }).click();
  await expect(page.getByText("申請を取り消しました。")).toBeVisible();

  await attendanceDay.getByRole("button", { name: "修正を申請" }).click();
  await page.getByLabel("1件目の時刻").fill(`${workDate}T${earlierTime}`);
  await page.getByLabel("修正理由").fill("管理者確認用の出勤時刻修正");
  await page.getByRole("button", { name: "この内容で申請" }).click();
  await expect(page.getByText("審査待ち", { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: false, path: "/tmp/kinmu-os-mobile-records.png" });

  await page.goto("/requests");
  await expect(page.getByRole("heading", { level: 1, name: "申請履歴" })).toBeVisible();
  await expect(page.getByRole("link", { name: "詳細を確認" }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1, name: "プロフィール" })).toBeVisible();
  await expect(page.getByRole("main").getByText("従業員 花子")).toBeVisible();
  await page.goto("/about");
  await expect(page.getByRole("heading", { level: 1, name: "Kinmu-OSについて" })).toBeVisible();
  await expect(page.getByText("GNU Affero General Public License v3.0 only")).toBeVisible();
  await expect(page.getByRole("link", { name: /github\.com/ })).toBeVisible();
  await expect(page.locator("nextjs-portal")).toHaveCount(0);
  expect(consoleProblems.filter((problem) => !problem.includes("status of 422"))).toEqual([]);
});

test("HR reviews and approves an attendance correction", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, hrAdmin.email, hrAdmin.password);
  const employeesResponse = await page.request.get("/api/employees?status=all");
  const employeeRecords = (await employeesResponse.json()) as {
    employees: Array<{ employeeNumber: string; id: string }>;
  };
  const employeeRecord = employeeRecords.employees.find(
    (record) => record.employeeNumber === employee.employeeNumber,
  );
  expect(employeeRecord).toBeTruthy();
  await page.goto(`/attendance/corrections?status=pending&employeeId=${employeeRecord!.id}`);

  await expect(page).toHaveTitle("Kinmu-OS");
  await expect(page.getByRole("heading", { level: 1, name: "勤怠申請" })).toBeVisible();
  await expect(page.getByRole("link", { name: "勤怠申請" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: /従業員 花子/ }).click();
  await expect(page.getByText("管理者確認用の出勤時刻修正").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "修正前" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "申請後" })).toBeVisible();
  await expect(page.getByText("変更", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "却下する" })).toBeDisabled();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-correction-review-desktop.png" });

  await page.getByRole("button", { name: "承認する" }).click();
  const dialog = page.getByRole("alertdialog", { name: "勤怠修正を承認しますか？" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "承認して反映" }).click();
  await expect(page.getByText("勤怠修正を承認し、集計へ反映しました。")).toBeVisible();
  await expect(
    page.locator(".status-pill").getByText("承認済み", { exact: true }).first(),
  ).toBeVisible();

  await page.goto("/employees");
  await page.getByRole("button", { name: "一覧を読み込む" }).click();
  await expect(page.getByText(employee.employeeNumber)).toBeVisible();
  const preview = await page.request.post("/api/imports/employees", {
    data: {
      csv: [
        "employeeNumber,familyName,givenName,displayName,contactEmail,departmentCode,joinedOn,employmentType,status",
        "UI-PREVIEW,検証,次郎,検証 次郎,preview@example.com,UI-TEST,2026-04-01,full_time,active",
      ].join("\n"),
      mode: "preview",
    },
  });
  expect(preview.ok()).toBe(true);
  expect(((await preview.json()) as { errors: unknown[] }).errors).toEqual([]);
  const employeeCsv = await page.request.get("/api/exports/employees");
  expect(employeeCsv.ok()).toBe(true);
  expect(await employeeCsv.text()).toContain(employee.employeeNumber);
  const attendanceCsv = await page.request.get(
    `/api/exports/attendance?month=${new Date().toISOString().slice(0, 7)}`,
  );
  expect(attendanceCsv.ok()).toBe(true);
  expect(await attendanceCsv.text()).toContain("修正済み");

  await login(page, employee.email, employee.password);
  await page.goto("/attendance/me");
  await expect(page.getByText("修正済み", { exact: true }).first()).toBeVisible();
  await expect(
    page.locator(".status-pill").getByText("承認済み", { exact: true }).first(),
  ).toBeVisible();
  expect(consoleProblems).toEqual([]);
});

test("HR closes, reopens, and recloses a finished attendance month", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  const targetMonth = `2025-${String((Date.now() % 12) + 1).padStart(2, "0")}`;
  const workDate = `${targetMonth}-15`;
  const clockOutMinute = Date.now() % 50;
  const submitCorrection = async (minute: number, reason: string) => {
    const response = await page.request.post("/api/attendance/corrections", {
      data: {
        entries: [
          {
            occurredAt: `${workDate}T00:00:00.000Z`,
            originalEventId: null,
            type: "clock_in",
          },
          {
            occurredAt: `${workDate}T09:${String(minute).padStart(2, "0")}:30.000Z`,
            originalEventId: null,
            type: "clock_out",
          },
        ],
        reason,
        workDate,
      },
    });
    expect(response.status()).toBe(201);
  };
  const nextMonth = new Date(`${targetMonth}-01T00:00:00.000Z`);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const nextMonthStart = nextMonth.toISOString().slice(0, 10);
  let managedEmployeeId = "";
  const approvePendingCorrection = async () => {
    await page.goto(
      `/attendance/corrections?status=pending&employeeId=${managedEmployeeId}&from=${targetMonth}-01&to=${nextMonthStart}`,
    );
    await page.getByRole("button", { name: /従業員 花子/ }).click();
    await page.getByRole("button", { name: "承認する" }).click();
    await page
      .getByRole("alertdialog", { name: "勤怠修正を承認しますか？" })
      .getByRole("button", { name: "承認して反映" })
      .click();
    await expect(page.getByText("勤怠修正を承認し、集計へ反映しました。")).toBeVisible();
  };
  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, hrAdmin.email, hrAdmin.password);
  const employeesResponse = await page.request.get("/api/employees?status=all");
  const employeeRecords = (await employeesResponse.json()) as {
    employees: Array<{ employeeNumber: string; id: string }>;
  };
  managedEmployeeId =
    employeeRecords.employees.find((record) => record.employeeNumber === employee.employeeNumber)
      ?.id ?? "";
  expect(managedEmployeeId).not.toBe("");

  const staleResponse = await page.request.get(
    `/api/attendance/correction-reviews?status=pending&employeeId=${managedEmployeeId}&from=${targetMonth}-01&to=${nextMonthStart}`,
  );
  expect(staleResponse.ok()).toBe(true);
  const staleRequests = (await staleResponse.json()) as { requests: Array<{ id: string }> };
  for (const staleRequest of staleRequests.requests) {
    const reviewResponse = await page.request.patch(
      `/api/attendance/correction-reviews/${staleRequest.id}`,
      { data: { decision: "approve" } },
    );
    expect(reviewResponse.ok()).toBe(true);
  }

  const stateResponse = await page.request.get(`/api/attendance/closing?month=${targetMonth}`);
  expect(stateResponse.ok()).toBe(true);
  const state = (await stateResponse.json()) as {
    closing: { period: { status: "closed" | "open"; version: number } };
  };
  if (state.closing.period.status === "closed") {
    const reset = await page.request.post("/api/attendance/closing", {
      data: {
        action: "reopen",
        expectedVersion: state.closing.period.version,
        month: targetMonth,
        reason: "E2E検証を開始するため再開します",
      },
    });
    expect(reset.ok()).toBe(true);
  }

  await login(page, employee.email, employee.password);
  await submitCorrection(clockOutMinute, "月次締め前の勤務時刻を登録するため");
  await login(page, hrAdmin.email, hrAdmin.password);

  await page.goto("/attendance");
  await page.getByLabel("対象月").fill(targetMonth);
  await expect(page.getByText(`${formatYearMonth(targetMonth)} 月次勤怠`)).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "編集中" })).toBeVisible();
  // The month and its state appear only in the page header and next to the close operation.
  await expect(page.locator(".ui-page-header__context")).toHaveText(formatYearMonth(targetMonth));
  await expect(page.locator(".ui-page-header__status")).toHaveText("編集中");
  await expect(page.getByText("編集中", { exact: true })).toHaveCount(2);
  await expect(page.getByText(formatYearMonth(targetMonth), { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { exact: true, name: "表示" })).toHaveCount(0);
  await expect(
    page
      .locator(".attendance-closing__summary div")
      .filter({ hasText: "審査待ち" })
      .getByText("1件"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "この月を締める" })).toBeDisabled();
  await page.getByRole("link", { name: "審査待ち申請を確認" }).click();
  await approvePendingCorrection();
  await page.goto("/attendance");
  await page.getByLabel("対象月").fill(targetMonth);
  await page.getByRole("button", { name: "この月を締める" }).click();
  const closeDialog = page.getByRole("alertdialog", {
    name: `${formatYearMonth(targetMonth)}を締めますか？`,
  });
  await expect(closeDialog.getByText("締め後は勤怠を修正できません。")).toBeVisible();
  await closeDialog.getByRole("button", { name: "締めて確定" }).click();
  await expect(page.getByText("月次勤怠を締めました。")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "締め済み" })).toBeVisible();
  await expect(page.locator(".ui-page-header__status")).toHaveText("締め済み");
  await expect(page.getByText("締め済み", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/リビジョン \d+/)).toBeVisible();
  await expect(page.getByLabel("対象月")).toHaveValue(targetMonth);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-monthly-closing-desktop.png" });
  await page.setViewportSize({ height: 720, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v010-attendance-mobile.png" });
  await page.setViewportSize({ height: 900, width: 1440 });

  await login(page, employee.email, employee.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto(`/attendance/me?month=${targetMonth}`);
  await expect(page.getByText(/この月は締め済みです（リビジョン/)).toBeVisible();
  await expect(page.getByRole("button", { name: "締め済み" })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-monthly-closing-mobile.png" });

  await login(page, hrAdmin.email, hrAdmin.password);
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/attendance");
  await page.getByLabel("対象月").fill(targetMonth);
  await page.getByRole("button", { name: "締めを再開" }).click();
  const reopenDialog = page.getByRole("alertdialog", { name: "月次勤怠を再開しますか？" });
  await reopenDialog.getByLabel("再開理由（5文字以上）").fill("確定前の勤務内容を再確認するため");
  await expect(reopenDialog.getByLabel("再開理由（5文字以上）")).toBeFocused();
  await reopenDialog.getByRole("button", { name: "再開する" }).click();
  await expect(page.getByText("月次勤怠を再開しました。")).toBeVisible();

  await login(page, employee.email, employee.password);
  await submitCorrection(clockOutMinute + 5, "再開後に退勤時刻を修正するため");
  await login(page, hrAdmin.email, hrAdmin.password);
  await approvePendingCorrection();
  await page.goto("/attendance");
  await page.getByLabel("対象月").fill(targetMonth);
  await page.getByRole("button", { name: "この月を締める" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "締めて確定" }).click();
  await expect(page.getByText("月次勤怠を締めました。")).toBeVisible();
  await expect(page.getByText(/リビジョン \d+/)).toBeVisible();
  expect(consoleProblems).toEqual([]);
});

test("HR publishes a payroll profile, validates, generates, and preserves old runs", async ({
  page,
}) => {
  const consoleProblems = collectConsoleProblems(page);
  const targetMonth = `2024-${String((Date.now() % 12) + 1).padStart(2, "0")}`;
  const workDate = `${targetMonth}-14`;
  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, hrAdmin.email, hrAdmin.password);

  const initialClosingResponse = await page.request.get(
    `/api/attendance/closing?month=${targetMonth}`,
  );
  const initialClosing = (await initialClosingResponse.json()) as {
    closing: { period: { status: "closed" | "open"; version: number } };
  };
  if (initialClosing.closing.period.status === "closed") {
    const reopened = await page.request.post("/api/attendance/closing", {
      data: {
        action: "reopen",
        expectedVersion: initialClosing.closing.period.version,
        month: targetMonth,
        reason: "給与連携E2Eを再実行するため",
      },
    });
    expect(reopened.ok()).toBe(true);
  }

  const pendingResponse = await page.request.get(
    `/api/attendance/correction-reviews?status=pending&from=${targetMonth}-01&to=${targetMonth}-28`,
  );
  const pendingPayload = (await pendingResponse.json()) as {
    requests: Array<{ id: string; workDate: string }>;
  };
  let correctionId = pendingPayload.requests.find((request) => request.workDate === workDate)?.id;
  if (!correctionId) {
    await login(page, employee.email, employee.password);
    const correctionResponse = await page.request.post("/api/attendance/corrections", {
      data: {
        entries: [
          { occurredAt: `${workDate}T00:00:00.000Z`, originalEventId: null, type: "clock_in" },
          { occurredAt: `${workDate}T09:00:00.000Z`, originalEventId: null, type: "clock_out" },
        ],
        reason: "給与連携E2Eの締めスナップショットを作成するため",
        workDate,
      },
    });
    expect(correctionResponse.status()).toBe(201);
    const correction = (await correctionResponse.json()) as {
      correction: { request: { id: string } };
    };
    correctionId = correction.correction.request.id;
    await login(page, hrAdmin.email, hrAdmin.password);
  }
  const review = await page.request.patch(`/api/attendance/correction-reviews/${correctionId}`, {
    data: { decision: "approve" },
  });
  expect(review.ok()).toBe(true);
  const openStateResponse = await page.request.get(`/api/attendance/closing?month=${targetMonth}`);
  const openState = (await openStateResponse.json()) as {
    closing: { canClose: boolean; period: { version: number } };
  };
  expect(openState.closing.canClose).toBe(true);
  const closed = await page.request.post("/api/attendance/closing", {
    data: {
      action: "close",
      expectedVersion: openState.closing.period.version,
      month: targetMonth,
    },
  });
  expect(closed.ok()).toBe(true);

  const profilesResponse = await page.request.get("/api/payroll-exports/profiles");
  expect(profilesResponse.ok()).toBe(true);
  const profilesPayload = (await profilesResponse.json()) as {
    genericDraft: { draftConfig: unknown };
  };
  const createdProfileResponse = await page.request.post("/api/payroll-exports/profiles", {
    data: {
      config: profilesPayload.genericDraft.draftConfig,
      description: "Playwrightで公開・検査・再現性を確認するプロファイル",
      name: `E2E給与CSV-${runId}`,
    },
  });
  expect(createdProfileResponse.status()).toBe(201);
  const createdProfile = (await createdProfileResponse.json()) as {
    profile: { id: string };
  };

  await page.goto(`/payroll-exports/profiles/${createdProfile.profile.id}`);
  await expect(page.getByRole("heading", { level: 1, name: `E2E給与CSV-${runId}` })).toBeVisible();
  await page.setViewportSize({ height: 720, width: 320 });
  await page.getByRole("button", { name: "列を追加" }).click();
  const lateNightColumn = page.locator(".payroll-column-card").last();
  await lateNightColumn.getByLabel("列名").fill("深夜時間（時間）");
  await lateNightColumn.getByLabel("値の種類").selectOption({ label: "勤怠・従業員項目" });
  await lateNightColumn.getByLabel("参照項目").selectOption({ label: "深夜時間" });
  await expect(lateNightColumn).toContainText("残業時間と重なる分を含む");
  await lateNightColumn.getByLabel("変換").selectOption({ label: "小数時間" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await lateNightColumn.screenshot({ path: "/tmp/kinmu-v013-payroll-column-320.png" });
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.getByRole("button", { name: "ドラフトを保存・検査" }).click();
  await expect(page.getByText("設定を検査し、ドラフトを保存しました。")).toBeVisible();
  await page.getByRole("button", { name: "公開前の確認" }).click();
  const publishDialog = page.getByRole("alertdialog", {
    name: "新しい公開版を作成しますか？",
  });
  await expect(publishDialog).toBeVisible();
  await expect(publishDialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
  await publishDialog.getByRole("button", { name: "この設定を公開" }).click();
  await expect(page.getByText("プロファイルを不変の公開版として保存しました。")).toBeVisible();
  await expect(page.getByText("公開版は変更できません")).toBeVisible();

  await page.goto(`/payroll-exports/profiles/${createdProfile.profile.id}/mappings`);
  await page.getByLabel("従業員を検索").fill(employee.employeeNumber);
  const mappingCard = page
    .locator(".payroll-mapping-card")
    .filter({ hasText: employee.employeeNumber });
  await mappingCard.getByLabel("外部従業員コード").fill(`PAY-${runId}`);
  await mappingCard.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText(/外部従業員コードを更新しました/)).toBeVisible();
  const allMappingsResponse = await page.request.get(
    `/api/payroll-exports/profiles/${createdProfile.profile.id}/mappings`,
  );
  const allMappings = (await allMappingsResponse.json()) as {
    mappings: Array<{
      employeeId: string;
      externalEmployeeCode: string | null;
      mappingVersion: number | null;
    }>;
  };
  for (const [index, mapping] of allMappings.mappings.entries()) {
    if (mapping.externalEmployeeCode) continue;
    const saved = await page.request.patch(
      `/api/payroll-exports/profiles/${createdProfile.profile.id}/mappings`,
      {
        data: {
          employeeId: mapping.employeeId,
          expectedVersion: mapping.mappingVersion ?? 0,
          externalEmployeeCode: `AUTO-${index}-${runId}`,
        },
      },
    );
    expect(saved.ok()).toBe(true);
  }

  await page.goto(
    `/payroll-exports/inspect?month=${targetMonth}&profileId=${createdProfile.profile.id}`,
  );
  await expect(page.getByRole("heading", { level: 1, name: "全件検査・CSV生成" })).toBeVisible();
  await page.getByRole("button", { name: "全件検査を実行" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "CSVを生成できます" })).toBeVisible();
  await expect(
    page.locator(".payroll-validation-summary dl div").filter({ hasText: "エラー" }),
  ).toContainText("0件");
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-payroll-inspection-desktop.png" });

  await page.getByRole("button", { name: "生成内容を確認" }).click();
  const generationDialog = page.getByRole("alertdialog", {
    name: "この条件で給与連携CSVを生成しますか？",
  });
  await expect(generationDialog.getByText("このCSVは給与計算結果ではありません。")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(generationDialog).toBeHidden();
  await expect(page.getByRole("button", { name: "生成内容を確認" })).toBeFocused();
  await page.getByRole("button", { name: "生成内容を確認" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("alertdialog", { name: "この条件で給与連携CSVを生成しますか？" })
    .getByRole("button", { name: "確認してCSVを生成" })
    .click();
  await downloadPromise;
  const generationMessage = page.getByText(/CSVを生成しました。run ID:/);
  await expect(generationMessage).toBeVisible();
  const generatedRunId = (await generationMessage.textContent())?.split("run ID: ").at(-1);
  expect(generatedRunId).toBeTruthy();

  await page.goto("/payroll-exports/runs");
  const firstRun = page.locator(".payroll-run-list article").filter({ hasText: generatedRunId! });
  await expect(firstRun.getByText("現在の締め版")).toBeVisible();
  const runIdText = await firstRun.locator("code").first().textContent();
  expect(runIdText).toBeTruthy();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-payroll-runs-desktop.png" });

  const currentStateResponse = await page.request.get(
    `/api/attendance/closing?month=${targetMonth}`,
  );
  const currentState = (await currentStateResponse.json()) as {
    closing: { period: { version: number } };
  };
  const reopened = await page.request.post("/api/attendance/closing", {
    data: {
      action: "reopen",
      expectedVersion: currentState.closing.period.version,
      month: targetMonth,
      reason: "旧給与連携runの表示を確認するため",
    },
  });
  expect(reopened.ok()).toBe(true);
  const reopenedPeriod = (await reopened.json()) as { period: { version: number } };
  const reclosed = await page.request.post("/api/attendance/closing", {
    data: {
      action: "close",
      expectedVersion: reopenedPeriod.period.version,
      month: targetMonth,
    },
  });
  expect(reclosed.ok()).toBe(true);
  await page.reload();
  const oldRun = page.locator(".payroll-run-list article").filter({ hasText: runIdText! });
  await expect(oldRun.getByText("旧リビジョン")).toBeVisible();
  const redownloadPromise = page.waitForEvent("download");
  await oldRun.getByRole("button", { name: "整合性確認して再ダウンロード" }).click();
  await redownloadPromise;
  await expect(page.getByText(/SHA-256一致を確認しました/)).toBeVisible();

  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/payroll-exports/profiles");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.goto(`/payroll-exports/profiles/${createdProfile.profile.id}/mappings`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.goto("/payroll-exports/runs");
  await expect(page.locator(".payroll-run-list article").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-payroll-runs-mobile.png" });
  expect(consoleProblems.filter((problem) => !problem.includes("eval() is not supported"))).toEqual(
    [],
  );
});

test("HR configures leave and an employee completes the mobile request workflow", async ({
  page,
}) => {
  const consoleProblems = collectConsoleProblems(page);
  const currentDate = new Date();
  const workday = new Date(currentDate);
  workday.setUTCDate(workday.getUTCDate() + 3);
  while (workday.getUTCDay() === 0 || workday.getUTCDay() === 6) {
    workday.setUTCDate(workday.getUTCDate() + 1);
  }
  const workDate = workday.toISOString().slice(0, 10);
  const grantedOn = currentDate.toISOString().slice(0, 10);

  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, hrAdmin.email, hrAdmin.password);
  const calendarResponse = await page.request.get("/api/calendar");
  const calendar = (await calendarResponse.json()) as {
    patterns: Array<{ id: string; status: "active" | "draft" | "inactive" }>;
  };
  const calendarWasActive = calendar.patterns.some((pattern) => pattern.status === "active");
  await page.goto("/calendar");
  await expect(page.getByRole("heading", { level: 1, name: "勤務カレンダー" })).toBeVisible();
  if (!calendarWasActive) {
    const activationButton = page.getByRole("button", { name: "影響を確認" }).first();
    await expect(activationButton).toBeVisible();
    await activationButton.click();
    const dialog = page.getByRole("alertdialog", { name: "勤務カレンダーを有効化しますか？" });
    await expect(dialog.getByText(/在籍従業員/)).toBeVisible();
    await dialog.getByRole("button", { name: "この内容で有効化" }).click();
    await expect(page.getByText(/勤務カレンダーを有効化しました/)).toBeVisible();
  }
  await expect(page.getByRole("cell", { name: "有効", exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v04-calendar-desktop.png" });

  const typesResponse = await page.request.get("/api/leave/types");
  const typePayload = (await typesResponse.json()) as {
    leaveTypes: Array<{ code: string; id: string }>;
  };
  let leaveType = typePayload.leaveTypes.find((item) => item.code === "E2EPAID");
  if (!leaveType) {
    const createType = await page.request.post("/api/leave/types", {
      data: {
        action: "create",
        code: "E2EPAID",
        consumesBalance: true,
        effectiveFrom: "2026-01-01",
        name: "E2E年次有給休暇",
        paid: true,
        requestable: true,
      },
    });
    expect(createType.status()).toBe(201);
    leaveType = ((await createType.json()) as { leaveType: { code: string; id: string } })
      .leaveType;
  }

  const employeesResponse = await page.request.get("/api/employees?status=all");
  const employeeRecords = (await employeesResponse.json()) as {
    employees: Array<{ employeeNumber: string; id: string }>;
  };
  const employeeRecord = employeeRecords.employees.find(
    (record) => record.employeeNumber === employee.employeeNumber,
  );
  expect(employeeRecord).toBeTruthy();

  await page.goto("/leave/manage");
  await expect(page.getByRole("heading", { level: 1, name: "休暇管理" })).toBeVisible();
  const balanceForm = page.locator("form").filter({ has: page.locator("#balance-employee") });
  await balanceForm.locator("#balance-employee").selectOption(employeeRecord!.id);
  await balanceForm.locator("#balance-type").selectOption(leaveType!.id);
  await balanceForm.locator("#balance-date").fill(grantedOn);
  await balanceForm.locator("#balance-units").fill("4");
  await balanceForm.locator("#balance-reason").fill("E2E年度付与");
  await balanceForm.getByRole("button", { name: "台帳へ記録" }).click();
  await expect(page.getByText("休暇を付与しました。")).toBeVisible();
  const grantRow = page
    .getByRole("table", { name: "休暇台帳" })
    .getByRole("row")
    .filter({ hasText: "E2E年度付与" });
  await expect(grantRow.getByRole("cell", { exact: true, name: "付与" })).toBeVisible();
  await expect(grantRow).toContainText("+4（2日）");
  await expect(grantRow).not.toContainText("grant");
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v04-leave-manage-desktop.png" });

  await login(page, employee.email, employee.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/leave");
  await expect(page.getByRole("heading", { level: 1, name: "休暇" })).toBeVisible();
  await expect(page.getByText("E2E年次有給休暇").first()).toBeVisible();
  const applyTab = page.getByRole("tab", { name: "申請する" });
  const historyTab = page.getByRole("tab", { name: "履歴" });
  await expect(applyTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 2, name: "申請履歴" })).toBeHidden();
  const submitLeave = async () => {
    await page.getByLabel("休暇種別").selectOption(leaveType!.id);
    await page.getByLabel("申請単位").selectOption("full_day");
    await page.getByLabel("開始日").fill(workDate);
    await page.getByLabel("終了日").fill(workDate);
    await page.getByLabel("申請理由").fill("E2E休暇申請");
    await page.getByRole("button", { name: "対象日と残高を確認" }).click();
    const requestDialog = page.getByRole("alertdialog", { name: "休暇申請を送信しますか？" });
    await expect(requestDialog.getByText(formatWorkDate(workDate))).toBeVisible();
    await requestDialog.getByRole("button", { name: "この内容で申請" }).click();
  };
  await submitLeave();
  // The result, the updated balance and the way to the history come before the form.
  const leaveResult = page.getByRole("status").filter({ hasText: "休暇申請を提出しました" });
  await expect(leaveResult).toBeVisible();
  await expect(leaveResult).toContainText("利用可能残高");
  await expect(leaveResult).toContainText("審査待ち 1日");
  const resultBox = await leaveResult.boundingBox();
  const formBox = await page.getByLabel("休暇種別").boundingBox();
  expect(resultBox!.y).toBeLessThan(formBox!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  // Cancelling from the history keeps the history view, also after a reload.
  await leaveResult.getByRole("button", { name: "申請履歴で確認" }).click();
  await expect(historyTab).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/leave\?view=history$/);
  const pendingLeave = page
    .getByRole("table", { name: "休暇申請履歴" })
    .getByRole("row")
    .filter({ hasText: "審査待ち" })
    .first();
  await pendingLeave.getByRole("button", { name: "取り消す" }).click();
  await page
    .getByRole("alertdialog", { name: "審査待ち申請を取り消しますか？" })
    .getByRole("button", { name: "申請を取り消す" })
    .click();
  await expect(page.getByText("審査待ちの休暇申請を取り消しました。")).toBeVisible();
  await expect(historyTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 2, name: "残高の履歴" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v010-leave-history-mobile.png" });
  await page.reload();
  await expect(page.getByRole("tab", { name: "履歴" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 2, name: "申請履歴" })).toBeVisible();

  // Keyboard: arrow keys move between the two views.
  await page.getByRole("tab", { name: "履歴" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(applyTab).toBeFocused();
  await expect(applyTab).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/leave$/);
  await submitLeave();
  await expect(leaveResult).toBeVisible();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v04-leave-mobile.png" });

  await login(page, hrAdmin.email, hrAdmin.password);
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/leave/reviews?status=pending");
  await expect(page.getByRole("heading", { level: 1, name: "休暇審査" })).toBeVisible();
  const requestButton = page
    .locator(".review-list button")
    .filter({ hasText: employee.employeeNumber })
    .first();
  await requestButton.click();
  await expect(page.getByText("E2E休暇申請")).toBeVisible();
  await expect(page.getByRole("cell", { name: formatWorkDate(workDate) })).toBeVisible();
  await page.getByRole("button", { name: "承認内容を確認" }).click();
  await page
    .getByRole("alertdialog", { name: "休暇申請を承認しますか？" })
    .getByRole("button", { name: "休暇を承認" })
    .click();
  await expect(page.getByText("休暇申請を承認しました。")).toBeVisible();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v04-leave-review-desktop.png" });

  const leaveCsv = await page.request.get(
    "/api/exports/leave-ledger?employeeId=" + employeeRecord!.id,
  );
  expect(leaveCsv.ok()).toBe(true);
  expect(await leaveCsv.text()).toContain("E2EPAID");
  expect(consoleProblems).toEqual([]);
});

test("role-specific guide navigation is accessible and responsive", async ({ page }) => {
  const consoleProblems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, hrAdmin.email, hrAdmin.password);
  await page.goto("/about");
  await page.getByRole("link", { name: "ガイドを開く" }).click();

  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("heading", { level: 1, name: "利用ガイド" })).toBeVisible();
  await expect(page.getByText("ログイン中の役割: 労務管理者")).toBeVisible();
  const adminCards = page.locator(".guide-card");
  await expect(adminCards.first()).toContainText("業務の全体フロー");
  await adminCards.first().focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/guide\/workflow$/);
  await expect(page.getByRole("heading", { level: 1, name: "業務の全体フロー" })).toBeVisible();
  await page.locator(".guide-prose").getByRole("link", { name: "初期設定と従業員管理" }).click();
  await expect(page).toHaveURL(/\/guide\/admin-setup$/);
  await expect(page.getByRole("heading", { level: 1, name: "初期設定と従業員管理" })).toBeVisible();
  await expect(page.locator(".guide-breadcrumb")).toContainText("利用ガイド");
  await expect(page.getByText("対象役割所有者・労務管理者")).toBeVisible();
  await page.getByRole("link", { name: "ガイド一覧へ戻る" }).click();
  await expect(page).toHaveURL(/\/guide$/);
  const articleHrefs = await page
    .locator(".guide-card")
    .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).getAttribute("href")));
  expect(articleHrefs).toHaveLength(14);
  for (const href of articleHrefs) {
    expect(href).toBeTruthy();
    const response = await page.goto(href!);
    expect(response?.ok()).toBe(true);
    await expect(page.locator(".guide-prose h1")).toHaveCount(1);
    await expect(page.locator(".guide-load-error")).toHaveCount(0);
  }
  await page.goto("/guide");
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-guide-desktop.png" });

  const notFoundResponse = await page.goto("/guide/not-a-guide");
  expect(notFoundResponse?.status()).toBe(404);
  await expect(page.locator(".guide-prose")).toHaveCount(0);

  await login(page, employee.email, employee.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/guide");
  await expect(page.getByText("ログイン中の役割: 従業員")).toBeVisible();
  const forbiddenGuide = await page.goto("/guide/admin-setup");
  expect(forbiddenGuide?.status()).toBe(404);
  await page.goto("/guide");
  await expect(page.locator(".guide-card").first()).toContainText("業務の全体フロー");
  await page.locator(".guide-card").first().click();
  await expect(page).toHaveURL(/\/guide\/workflow$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await expect(page.getByRole("heading", { level: 1, name: "業務の全体フロー" })).toBeVisible();
  await page.locator(".guide-prose").getByRole("link", { name: "残業・休日出勤" }).click();
  await expect(page).toHaveURL(/\/guide\/overtime-requests$/);
  await expect(page.getByRole("heading", { level: 1, name: "残業・休日出勤申請" })).toBeVisible();
  await expect(page.locator(".guide-breadcrumb")).toContainText("残業・休日出勤申請");
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-guide-mobile.png" });
  expect(consoleProblems.filter((problem) => !problem.includes("status of 404"))).toEqual([]);
});

test("employee overtime request, HR review, notification, and difference work at 320 pixels", async ({
  page,
}) => {
  const consoleProblems = collectConsoleProblems(page);
  const candidate = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);

  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, hrAdmin.email, hrAdmin.password);
  const policiesResponse = await page.request.get("/api/overtime/policies");
  const existingPolicyDates = new Set(
    (
      (await policiesResponse.json()) as { policies: Array<{ effectiveFrom: string }> }
    ).policies.map((policy) => policy.effectiveFrom),
  );
  while (
    candidate.getUTCDay() === 0 ||
    candidate.getUTCDay() === 6 ||
    existingPolicyDates.has(candidate.toISOString().slice(0, 10))
  ) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  const workDate = candidate.toISOString().slice(0, 10);
  await page.goto("/overtime/settings");
  await expect(page.getByRole("heading", { level: 1, name: "残業申請設定" })).toBeVisible();
  await page.getByLabel("適用開始日").fill(workDate);
  await page.getByLabel("時刻の入力単位").selectOption("15");
  await page.getByLabel("実績差異の許容").fill("15");
  await page.getByRole("button", { exact: true, name: "ドラフトを保存" }).click();
  await expect(page.getByText("残業申請設定をドラフト保存しました。")).toBeVisible();
  await page.getByRole("button", { name: "影響を確認して有効化" }).click();
  const policyDialog = page.getByRole("alertdialog", { name: "設定の影響を確認" });
  await expect(policyDialog.getByText(/対象従業員/)).toBeVisible();
  await policyDialog.getByRole("button", { name: "この設定を有効化" }).click();
  await expect(page.getByText("残業申請設定を有効化しました。")).toBeVisible();

  await login(page, employee.email, employee.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/overtime");
  await expect(page.getByRole("heading", { level: 1, name: "残業・休日出勤" })).toBeVisible();
  await page.getByLabel("勤務日").fill(workDate);
  await page.getByLabel("予定開始").fill("18:00");
  await page.getByLabel("予定終了").fill("19:00");
  await page.getByLabel("予定休憩").fill("0");
  await page.getByLabel("申請理由").fill("E2E残業申請の確認");
  const headingLevels = await page
    .locator("main h1, main h2, main h3")
    .evaluateAll((headings) => headings.map((heading) => Number(heading.tagName.slice(1))));
  expect(headingLevels[0]).toBe(1);
  expect(
    headingLevels.every((level, index) => index === 0 || level <= headingLevels[index - 1] + 1),
  ).toBe(true);
  const previewButton = page.getByRole("button", { name: "勤務予定と申請分数を確認" });
  // Wait until the button really holds focus, so Enter is not typed into the reason field.
  await expect(async () => {
    await previewButton.focus();
    await expect(previewButton).toBeFocused({ timeout: 500 });
  }).toPass();
  await page.keyboard.press("Enter");
  const requestDialog = page.getByRole("alertdialog", { name: "申請内容を確認" });
  await expect(requestDialog.getByText("60分")).toBeVisible();
  const cancelRequestButton = requestDialog.getByRole("button", { name: "キャンセル" });
  const submitRequestButton = requestDialog.getByRole("button", { name: "この内容で申請" });
  await expect(cancelRequestButton).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(submitRequestButton).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancelRequestButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(requestDialog).toBeHidden();
  await expect(previewButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(requestDialog).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(submitRequestButton).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("残業・休日出勤申請を送信しました。")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v05-overtime-mobile.png" });

  await login(page, hrAdmin.email, hrAdmin.password);
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/");
  const pendingOvertimeSummary = page
    .locator(".dashboard-summary > div")
    .filter({ hasText: "審査待ち残業" });
  // The home counts this month's requests, and near the end of a month the request is for the next.
  const thisMonth = organizationDate().slice(0, 7);
  await expect(pendingOvertimeSummary).toHaveAttribute(
    "data-state",
    workDate.startsWith(thisMonth) ? "attention" : "quiet",
  );
  await expect(
    page.locator(".dashboard-summary > div").filter({ hasText: "今月の深夜" }).locator("dd"),
  ).toHaveText(/^(\d+時間(\d+分)?|\d+分)$/);
  await expect(page.getByRole("heading", { level: 2, name: "審査待ち" })).toBeVisible();
  const summaryStates = await page.locator(".dashboard-summary > div").evaluateAll((items) =>
    items.map((item) => ({
      state: item.getAttribute("data-state"),
      value: item.querySelector("dd")?.textContent ?? "",
    })),
  );
  for (const item of summaryStates.filter((entry) => entry.state !== "info")) {
    expect(item.state).toBe(item.value.startsWith("0") ? "quiet" : "attention");
  }
  await expect(page.getByText("確認が必要な項目と、次に進める月次業務をまとめます。")).toHaveCount(
    1,
  );
  // Each action needing attention is one whole-row link, large enough to tap.
  await page.route("**/api/action-items?summary=true", (route) =>
    route.fulfill({
      json: {
        allTotal: 2,
        checkedAt: new Date().toISOString(),
        counts: { open_punch: 2, overdue_approval: 0, returned_request: 0, unresolved_day: 0 },
        departments: [],
        employees: [],
        items: [],
        page: 1,
        pageSize: 50,
        timezone: "Asia/Tokyo",
        total: 2,
      },
    }),
  );
  await page.reload();
  const actionRow = page.locator(".action-summary__row").first();
  await expect(actionRow).toBeVisible();
  await expect(actionRow).toContainText("2件");
  await expect(actionRow).toHaveAttribute("href", /^\/action-items\?kind=/);
  expect((await actionRow.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await page.unroute("**/api/action-items?summary=true");
  await page.reload();
  await expect(page.locator(".action-summary__status")).toBeVisible();
  await page.setViewportSize({ height: 720, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v010-home-mobile.png" });
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v010-home-desktop.png" });
  const pendingOvertimeLink = pendingOvertimeSummary.getByRole("link");
  await expect(pendingOvertimeLink).toHaveAttribute(
    "href",
    "/approvals?status=pending&requestType=overtime",
  );
  await pendingOvertimeLink.click();
  await expect(page).toHaveURL(/\/approvals\?status=pending&requestType=overtime/);
  const reviewItem = page
    .getByRole("row")
    .filter({ hasText: formatWorkDate(workDate) })
    .filter({ hasText: "残業" })
    .getByRole("link", { name: "内容を確認して審査" });
  await expect(reviewItem).toHaveCount(1);
  await reviewItem.click();
  await expect(page.getByRole("heading", { level: 1, name: "残業の確認" })).toBeVisible();
  const approvalContent = page.getByLabel("第1版の申請内容");
  await expect(approvalContent).toContainText("予定時刻");
  await expect(approvalContent).toContainText("18:00〜19:00");
  await expect(approvalContent).toContainText("1時間");
  await expect(approvalContent).toContainText(formatWorkDate(workDate));
  const approvalText = (await page.locator("main").textContent()) ?? "";
  expect(approvalText).not.toMatch(/policyId|workRuleSnapshot|requestType|T\d{2}:\d{2}:\d{2}/);
  expect(approvalText).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  const reviewButton = page.getByRole("button", { name: "承認する" });
  await reviewButton.focus();
  await page.keyboard.press("Enter");
  const reviewDialog = page.getByRole("alertdialog", { name: "この審査結果でよいですか？" });
  await expect(reviewDialog.getByRole("button", { name: "キャンセル" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(reviewDialog.getByRole("button", { name: "承認を確定" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("申請を承認しました。")).toBeVisible();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v05-overtime-review-desktop.png" });
  await page.setViewportSize({ height: 720, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v010-approval-mobile.png" });
  await page.setViewportSize({ height: 900, width: 1440 });

  await login(page, employee.email, employee.password);
  const correctionResponse = await page.request.post("/api/attendance/corrections", {
    data: {
      entries: [
        { occurredAt: `${workDate}T00:00:00.000Z`, type: "clock_in" },
        { occurredAt: `${workDate}T03:00:00.000Z`, type: "break_start" },
        { occurredAt: `${workDate}T04:00:00.000Z`, type: "break_end" },
        { occurredAt: `${workDate}T10:00:00.000Z`, type: "clock_out" },
      ],
      reason: "E2E残業申請と実績差異を確認するため",
      workDate,
    },
  });
  expect(correctionResponse.ok()).toBe(true);
  const correction = (await correctionResponse.json()) as {
    correction: { request: { id: string } };
  };
  await login(page, hrAdmin.email, hrAdmin.password);
  const correctionReview = await page.request.patch(
    `/api/attendance/correction-reviews/${correction.correction.request.id}`,
    { data: { decision: "approve" } },
  );
  expect(correctionReview.ok()).toBe(true);
  await page.goto(`/attendance?month=${workDate.slice(0, 7)}&overtimeStatus=within_request`);
  // An applied advanced condition is rendered expanded, never hidden.
  await expect(page.locator(".attendance-filters__advanced")).toHaveAttribute("open", "");
  await expect(page.getByLabel("実績差異")).toBeVisible();
  await expect(page.getByLabel("実績差異")).toHaveValue("within_request");
  const reconciledRow = page
    .getByRole("row")
    .filter({ hasText: "従業員 花子" })
    .filter({ hasText: formatDayOfMonth(workDate) });
  await expect(reconciledRow).toContainText("申請内");

  const auditResponse = await page.request.get(
    `/api/audit?action=overtime_request_approved&overtimeRequestKind=overtime&targetMonth=${workDate.slice(0, 7)}`,
  );
  expect(auditResponse.ok()).toBe(true);
  const audit = (await auditResponse.json()) as {
    logs: Array<{ action: string; metadata: { workDate?: string } }>;
  };
  expect(audit.logs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        action: "overtime_request_approved",
        metadata: expect.objectContaining({ workDate }),
      }),
    ]),
  );

  const attendanceCsv = await page.request.get(
    `/api/exports/attendance?month=${workDate.slice(0, 7)}&requestStatus=approved&overtimeStatus=within_request`,
  );
  expect(attendanceCsv.ok()).toBe(true);
  const csvText = await attendanceCsv.text();
  expect(csvText.charCodeAt(0)).toBe(0xfeff);
  expect(csvText).toContain("残業・休日出勤申請ID");
  expect(csvText).toContain("実績差異状態");
  expect(csvText).toContain("法令適合を自動判定しません");

  await login(page, employee.email, employee.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/notifications");
  await expect(page.getByText("残業申請が承認されました").first()).toBeVisible();
  const notificationButton = page.getByRole("button", { name: /残業申請が承認されました/ }).first();
  await notificationButton.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/requests\/[0-9a-f-]+$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(consoleProblems).toEqual([]);
});

test("proxy attendance correction is returned, revised, approved, and closed through the unified flow", async ({
  page,
}) => {
  const consoleProblems = collectConsoleProblems(page);
  const scenarioStamp = Date.now();
  await login(page, hrAdmin.email, hrAdmin.password);
  // This scenario closes its month, so on data kept from an earlier run pick one still open.
  let targetMonth: string | undefined;
  for (let offset = 0; offset < 5 && !targetMonth; offset += 1) {
    const month = `2026-${String(((scenarioStamp + offset) % 5) + 1).padStart(2, "0")}`;
    const state = (await (
      await page.request.get(`/api/attendance/closing?month=${month}`)
    ).json()) as { closing: { period: { status: "closed" | "open" } } };
    if (state.closing.period.status === "open") targetMonth = month;
  }
  expect(targetMonth, "a month that is not closed yet").toBeTruthy();
  const workDate = `${targetMonth}-${String((Math.floor(scenarioStamp / 5) % 20) + 1).padStart(2, "0")}`;

  const [usersResponse, departmentsResponse, employeesResponse] = await Promise.all([
    page.request.get("/api/users"),
    page.request.get("/api/departments"),
    page.request.get("/api/employees"),
  ]);
  expect(usersResponse.ok()).toBe(true);
  expect(departmentsResponse.ok()).toBe(true);
  expect(employeesResponse.ok()).toBe(true);
  const { users } = (await usersResponse.json()) as {
    users: Array<{ email: string; id: string }>;
  };
  const { departments } = (await departmentsResponse.json()) as {
    departments: Array<{ code: string; id: string }>;
  };
  const { employees } = (await employeesResponse.json()) as {
    employees: Array<{ employeeNumber: string; id: string }>;
  };
  const approverUser = users.find((user) => user.email === approver.email);
  const department = departments.find((item) => item.code === "UI-TEST");
  const targetEmployee = employees.find((item) => item.employeeNumber === employee.employeeNumber);
  expect(approverUser).toBeTruthy();
  expect(department).toBeTruthy();
  expect(targetEmployee).toBeTruthy();

  const routesResponse = await page.request.get("/api/approvals/routes");
  expect(routesResponse.ok()).toBe(true);
  const { routes } = (await routesResponse.json()) as {
    routes: Array<{
      approverUserId: string;
      departmentId: string;
      effectiveTo: string | null;
      requestType: string;
    }>;
  };
  if (
    !routes.some(
      (route) =>
        route.approverUserId === approverUser!.id &&
        route.departmentId === department!.id &&
        route.requestType === "attendance_correction" &&
        !route.effectiveTo,
    )
  ) {
    const routeResponse = await page.request.post("/api/approvals/routes", {
      data: {
        approverUserId: approverUser!.id,
        departmentId: department!.id,
        dueDays: 2,
        effectiveFrom: new Date().toISOString().slice(0, 10),
        requestType: "attendance_correction",
      },
    });
    expect(routeResponse.status()).toBe(201);
  }

  // The browser runs in UTC; the times typed here are the organization's (Asia/Tokyo).
  await page.setViewportSize({ height: 900, width: 320 });
  await page.goto("/approvals/proxy");
  await page.getByRole("combobox", { name: "対象従業員" }).selectOption(targetEmployee!.id);
  await page.getByLabel("代理作成理由").fill("本人から電話で依頼を受けたため");
  await page.getByLabel("勤務日").fill(workDate);
  await page.getByLabel("1件目の時刻").fill(`${workDate}T09:00`);
  await page.getByLabel("2件目の時刻").fill(`${workDate}T18:00`);
  await page.getByLabel("申請理由").fill("代理作成から差し戻し・再申請までを確認");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const proxyRequest = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/attendance/corrections") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "通常の検証を行って代理申請" }).click();
  expect((await proxyRequest).status()).toBe(201);
  await page.setViewportSize({ height: 900, width: 1280 });

  await login(page, approver.email, approver.password);
  await page.goto("/approvals?status=pending&requestType=attendance_correction");
  const pendingRow = page
    .getByRole("row")
    .filter({ hasText: formatWorkDate(workDate) })
    .filter({ hasText: "勤怠修正" });
  await expect(pendingRow).toHaveCount(1);
  await pendingRow.getByRole("link", { name: "内容を確認して審査" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "勤怠修正の確認" })).toBeVisible();
  await expect(page.getByText("管理者による代理作成")).toBeVisible();
  await expect(page.getByText(/(^|[^\d:])9:00($|[^\d])/).first()).toBeVisible();
  await expect(page.getByText(/18:00/).first()).toBeVisible();
  await page.getByLabel("審査コメント").fill("退勤時刻の根拠を確認して再申請してください。");
  await page.getByRole("button", { name: "修正を依頼して差し戻す" }).click();
  const returnDialog = page.getByRole("alertdialog", {
    name: "この審査結果でよいですか？",
  });
  await returnDialog.getByRole("button", { name: "差し戻しを確定" }).click();
  await expect(page.getByText("理由を添えて差し戻しました。")).toBeVisible();
  await expect(page.getByText("差し戻し中", { exact: true })).toBeVisible();

  await login(page, employee.email, employee.password);
  const actionReturn = `/action-items?kind=returned_request&month=${workDate.slice(0, 7)}`;
  await page.goto(actionReturn);
  const returnedRow = page
    .locator(".action-item-list > li")
    .filter({ hasText: formatWorkDate(workDate) });
  await expect(returnedRow).toHaveCount(1);
  await returnedRow.getByRole("link", { name: "修正・再申請する" }).click();
  await expect(page.getByText("退勤時刻の根拠を確認して再申請してください。")).toBeVisible();
  await expect(page.locator("#entry-time-0")).toHaveValue(`${workDate}T09:00`);
  await expect(page.locator("#entry-time-1")).toHaveValue(`${workDate}T18:00`);
  await page.setViewportSize({ height: 900, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.getByLabel("申請理由").fill("本人確認済み。退勤記録を再確認しました。");
  await page.getByRole("button", { name: "修正内容を再申請" }).click();
  await expect(page.getByText("修正内容を再申請しました。")).toBeVisible();
  await expect(page.getByText("第2版", { exact: true })).toBeVisible();
  const resubmitted = (await (
    await page.request.get(`/api/requests/${page.url().match(/requests\/([0-9a-f-]{36})/)![1]}`)
  ).json()) as { detail: { domain: { entries: Array<{ kind: string; occurredAt: string }> } } };
  expect(
    resubmitted.detail.domain.entries
      .filter((entry) => entry.kind === "requested")
      .map((entry) => entry.occurredAt),
  ).toEqual([`${workDate}T00:00:00.000Z`, `${workDate}T09:00:00.000Z`]);
  await page.getByRole("link", { name: "要対応一覧へ戻る" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/action-items\\?kind=returned_request&month=${workDate.slice(0, 7)}$`),
  );
  await expect(page.locator(".action-item-list > li")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "0件中" })).toBeVisible();

  await login(page, approver.email, approver.password);
  await page.goto("/approvals?status=pending&requestType=attendance_correction");
  const resubmittedRow = page
    .getByRole("row")
    .filter({ hasText: formatWorkDate(workDate) })
    .filter({ hasText: "勤怠修正" });
  await expect(resubmittedRow).toHaveCount(1);
  await resubmittedRow.getByRole("link", { name: "内容を確認して審査" }).click();
  await page.getByRole("button", { name: "承認する" }).click();
  const approveDialog = page.getByRole("alertdialog", {
    name: "この審査結果でよいですか？",
  });
  await approveDialog.getByRole("button", { name: "承認を確定" }).click();
  await expect(page.getByText("申請を承認しました。")).toBeVisible();
  await expect(page.getByText("承認済み", { exact: true })).toBeVisible();

  await login(page, employee.email, employee.password);
  await page.goto("/notifications");
  await expect(page.getByText("勤怠修正申請が承認されました").first()).toBeVisible();

  await login(page, hrAdmin.email, hrAdmin.password);
  const closingResponse = await page.request.get(
    `/api/attendance/closing?month=${workDate.slice(0, 7)}`,
  );
  expect(closingResponse.ok()).toBe(true);
  const closing = (await closingResponse.json()) as {
    closing: { canClose: boolean; period: { version: number } };
  };
  expect(closing.closing.canClose).toBe(true);
  const closeResponse = await page.request.post("/api/attendance/closing", {
    data: {
      action: "close",
      expectedVersion: closing.closing.period.version,
      month: workDate.slice(0, 7),
    },
  });
  const closePayload = (await closeResponse.json()) as { error?: string };
  expect(closeResponse.ok(), closePayload.error).toBe(true);
  expect(consoleProblems).toEqual([]);
});

test("action center preserves filters, preselects correction context and resolves approved work", async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const workDate = "2026-08-04";
  await login(page, employee.email, employee.password);
  const initial = await page.request.post("/api/attendance/corrections", {
    data: {
      workDate,
      reason: "要対応の未退勤検証",
      entries: [{ type: "clock_in", occurredAt: `${workDate}T00:00:00Z` }],
    },
  });
  expect(initial.ok(), await initial.text()).toBe(true);
  const initialId = (await initial.json()).correction.request.id;
  await login(page, hrAdmin.email, hrAdmin.password);
  const approved = await page.request.patch(`/api/attendance/correction-reviews/${initialId}`, {
    data: { decision: "approve" },
  });
  expect(approved.ok(), await approved.text()).toBe(true);
  const people = (await (await page.request.get("/api/employees")).json()).employees;
  const target = people.find(
    (person: { employeeNumber: string }) => person.employeeNumber === employee.employeeNumber,
  );
  const returnTo = `/action-items?month=2026-08&kind=open_punch&employeeId=${target.id}`;
  await page.goto(returnTo);
  await expect(page).toHaveTitle(/Kinmu-OS/);
  await expect(page.getByRole("heading", { name: "要対応", exact: true, level: 1 })).toBeVisible();
  const row = page.locator(".action-item-list > li").filter({ hasText: formatWorkDate(workDate) });
  await expect(row).toHaveCount(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: "/tmp/kinmu-action-desktop.png", fullPage: true });
  await row.getByRole("link", { name: "代理で修正を申請" }).click();
  await expect(page.getByLabel("対象従業員")).toHaveValue(target.id);
  await expect(page.getByLabel("勤務日")).toHaveValue(workDate);
  await page.getByRole("link", { name: "要対応一覧へ戻る" }).click();
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(returnTo);
  await row.getByRole("link", { name: "勤務実績を確認" }).click();
  await expect(page.locator("#attendance-filter-employee")).toHaveValue(target.id);
  await expect(page.getByRole("row").filter({ hasText: formatDayOfMonth(workDate) })).toHaveCount(
    1,
  );
  await page.getByRole("link", { name: "要対応一覧へ戻る" }).click();
  await login(page, employee.email, employee.password);
  await page.goto(returnTo);
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(row).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/kinmu-action-mobile.png", fullPage: true });
  const primary = row.getByRole("link", { name: "勤務実績を確認" });
  await primary.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/attendance\/me/);
  await expect(page.getByRole("link", { name: "要対応一覧へ戻る" })).toBeVisible();
  const correction = await page.request.post("/api/attendance/corrections", {
    data: {
      workDate,
      reason: "退勤を追加",
      entries: [
        { type: "clock_in", occurredAt: `${workDate}T00:00:00Z` },
        { type: "clock_out", occurredAt: `${workDate}T09:00:00Z` },
      ],
    },
  });
  expect(correction.ok(), await correction.text()).toBe(true);
  const correctionId = (await correction.json()).correction.request.id;
  await page.getByRole("link", { name: "要対応一覧へ戻る" }).click();
  await expect(row).toContainText("審査待ち");
  await expect(row.getByRole("link", { name: "勤務実績を確認" })).toHaveCount(0);
  await login(page, hrAdmin.email, hrAdmin.password);
  const review = await page.request.patch(`/api/attendance/correction-reviews/${correctionId}`, {
    data: { decision: "approve" },
  });
  expect(review.ok(), await review.text()).toBe(true);
  await page.goto(returnTo);
  await expect(page.locator(".action-item-list > li")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "0件中" })).toBeVisible();
  await page.getByRole("button", { name: "条件を解除" }).click();
  await expect(page).toHaveURL(/action-items$/);
  expect(problems).toEqual([]);
});

test("action center renders loading, empty, filtered-empty and retry states", async ({ page }) => {
  await login(page, employee.email, employee.password);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const empty = {
    items: [],
    total: 0,
    allTotal: 0,
    counts: { overdue_approval: 0, returned_request: 0, open_punch: 0, unresolved_day: 0 },
    page: 1,
    pageSize: 50,
    checkedAt: new Date().toISOString(),
    timezone: "Asia/Tokyo",
    employees: [],
    departments: [],
  };
  let state = "loading";
  await page.route("**/api/action-items?**", async (route) => {
    if (state === "loading") await waiting;
    await route.fulfill({
      status: state === "error" ? 503 : 200,
      json:
        state === "error"
          ? { error: "検証用の一時エラー" }
          : { ...empty, allTotal: state === "filtered" ? 5 : 0 },
    });
  });
  await page.goto("/action-items");
  await expect(page.getByRole("status").filter({ hasText: "確認しています" })).toBeVisible();
  state = "empty";
  release();
  await expect(page.getByText("要対応はありません", { exact: true })).toBeVisible();
  state = "filtered";
  await page.getByRole("button", { name: "絞り込む" }).click();
  await expect(page.getByText("条件に一致する要対応はありません")).toBeVisible();
  state = "error";
  await page.getByRole("button", { name: "条件を解除" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "検証用の一時エラー" })).toBeVisible();
  state = "empty";
  await page.getByRole("button", { name: "再取得する" }).click();
  await expect(page.getByText("要対応はありません", { exact: true })).toBeVisible();
});

test("returned action disappears after cancellation", async ({ page }) => {
  await login(page, employee.email, employee.password);
  const workDate = "2026-08-06";
  const created = await page.request.post("/api/attendance/corrections", {
    data: {
      workDate,
      reason: "取消検証",
      entries: [
        { type: "clock_in", occurredAt: `${workDate}T00:00:00Z` },
        { type: "clock_out", occurredAt: `${workDate}T09:00:00Z` },
      ],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const cases = (await (await page.request.get("/api/requests")).json()).cases;
  const item = cases.find((row: { targetDate: string }) => row.targetDate === workDate);
  expect(item).toBeTruthy();
  await login(page, hrAdmin.email, hrAdmin.password);
  const detail = (await (await page.request.get(`/api/approvals/cases/${item.id}`)).json())
    .approvalCase;
  const returned = await page.request.post(`/api/approvals/cases/${item.id}`, {
    data: {
      action: "return",
      expectedVersion: detail.case.version,
      comment: "理由を確認してください",
    },
  });
  expect(returned.ok(), await returned.text()).toBe(true);
  await login(page, employee.email, employee.password);
  await page.goto("/action-items?month=2026-08&kind=returned_request");
  const row = page.locator(".action-item-list > li").filter({ hasText: formatWorkDate(workDate) });
  await row.getByRole("link", { name: "修正・再申請する" }).click();
  await page.getByRole("button", { name: "申請を取り消す" }).click();
  await expect(page.getByText("申請を取り消しました。")).toBeVisible();
  await page.getByRole("link", { name: "要対応一覧へ戻る" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "0件中" })).toBeVisible();
});

test("returned leave and overtime are named and lead to their revision", async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const workday = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000);
  while (workday.getUTCDay() === 0 || workday.getUTCDay() === 6) {
    workday.setUTCDate(workday.getUTCDate() + 1);
  }
  const workDate = workday.toISOString().slice(0, 10);
  const comment = "内容を確認してください";
  await login(page, employee.email, employee.password);
  const { leaveTypes } = (await (await page.request.get("/api/leave/types")).json()) as {
    leaveTypes: Array<{ code: string; id: string }>;
  };
  const leave = await page.request.post("/api/leave/requests", {
    data: {
      action: "create",
      from: workDate,
      leaveTypeId: leaveTypes.find((item) => item.code === "E2EPAID")!.id,
      reason: "差し戻し表示の検証（休暇）",
      to: workDate,
      unit: "full_day",
    },
  });
  expect(leave.status(), await leave.text()).toBe(201);
  const overtime = await page.request.post("/api/overtime/requests", {
    data: {
      action: "create",
      endTime: "19:00",
      plannedBreakMinutes: 0,
      reason: "差し戻し表示の検証（残業）",
      startTime: "18:00",
      workDate,
    },
  });
  expect(overtime.status(), await overtime.text()).toBe(201);
  const { cases } = (await (await page.request.get("/api/requests")).json()) as {
    cases: Array<{ id: string; requestType: string; targetDate: string; version: number }>;
  };
  const targets = cases.filter((item) => item.targetDate === workDate);
  expect(targets.map((item) => item.requestType).sort()).toEqual(["leave", "overtime"]);

  await login(page, hrAdmin.email, hrAdmin.password);
  for (const item of targets) {
    const detail = (await (await page.request.get(`/api/approvals/cases/${item.id}`)).json())
      .approvalCase;
    const returned = await page.request.post(`/api/approvals/cases/${item.id}`, {
      data: { action: "return", comment, expectedVersion: detail.case.version },
    });
    expect(returned.ok(), await returned.text()).toBe(true);
  }
  // Reviewers can find returned requests on every screen that filters by state.
  await page.setViewportSize({ height: 900, width: 1440 });
  // Future days have no punches yet, so add some to the detail to check how they are named.
  await page.route(/\/api\/leave\/requests\/[0-9a-f-]+$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.detail.punches = ["clock_in", "clock_out"].map((type) => ({
      eventId: type,
      type,
      workDate,
    }));
    await route.fulfill({ json: body, response });
  });
  for (const path of ["/leave/reviews", "/overtime/reviews"]) {
    await page.goto(path);
    await page.getByLabel("状態").selectOption({ label: "差し戻し中" });
    const entry = page.locator(".review-list button");
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText("差し戻し中");
    await entry.click();
    await expect(page.locator(".review-detail .status-pill")).toHaveText("差し戻し中");
    if (path === "/leave/reviews") {
      await expect(page.getByRole("cell", { name: "出勤、退勤", exact: true })).toBeVisible();
    }
  }
  await page.unrouteAll();
  await page.goto("/attendance/corrections");
  await page.locator("#correction-filter-status").selectOption({ label: "差し戻し" });
  await page.getByRole("button", { name: "絞り込む" }).click();
  await expect(page.getByText("申請状態が正しくありません。")).toHaveCount(0);
  await page.goto(`/attendance?month=${workDate.slice(0, 7)}&requestStatus=returned`);
  await expect(page.getByText("残業申請: 差し戻し", { exact: true })).toBeVisible();
  await expect(page.locator('td[data-label="残業申請"]').first()).toContainText("差し戻し");
  await page.setViewportSize({ height: 1600, width: 320 });
  await page.locator('td[data-label="残業申請"]').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/kinmu-returned-attendance-320.png" });
  await page.goto("/approvals");
  await page.locator("#status").selectOption("returned");
  await page.getByRole("button", { name: "この条件で表示" }).click();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-returned-approvals-320.png" });
  const exported = await page.request.get(
    `/api/exports/attendance?month=${workDate.slice(0, 7)}&requestStatus=returned`,
  );
  expect(exported.ok(), await exported.text()).toBe(true);

  await login(page, employee.email, employee.password);
  await page.setViewportSize({ height: 720, width: 320 });
  for (const history of [
    { path: "/leave?view=history", reason: "差し戻し表示の検証（休暇）", table: "休暇申請履歴" },
    { path: "/overtime", reason: "差し戻し表示の検証（残業）", table: "残業・休日出勤申請履歴" },
  ]) {
    await page.goto(history.path);
    const row = page
      .getByRole("table", { name: history.table })
      .getByRole("row")
      .filter({ hasText: history.reason });
    await expect(row.locator(".status-pill")).toHaveText("差し戻し・修正待ち");
    await expect(row).toContainText(comment);
    // The unread count sits on the icon and does not push the menu item out of line.
    const menu = page.getByRole("navigation", { name: "モバイルメニュー" });
    await expect(menu.getByLabel(/件の未読通知/)).toBeVisible();
    const labelTops = await menu
      .locator("li")
      .evaluateAll((items) =>
        items.map((item) =>
          Math.round(
            item.querySelector("span:not(.notification-badge)")!.getBoundingClientRect().y,
          ),
        ),
      );
    expect(new Set(labelTops).size).toBe(1);
    // On a card, the note under the reason lines up with the value, not with the label.
    const reasonCell = row.locator('td[data-label="理由"]');
    const cellBox = await reasonCell.boundingBox();
    const noteBox = await reasonCell.locator("small").boundingBox();
    expect(noteBox!.x).toBeGreaterThan(cellBox!.x + cellBox!.width / 3);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `/tmp/kinmu-returned-${history.path.split(/[/?]/)[1]}-320.png`,
    });
    await row.getByRole("link", { name: "理由を確認して修正" }).click();
    await expect(page).toHaveURL(/\/requests\/[0-9a-f-]+$/);
    await expect(page.getByText(comment).first()).toBeVisible();
    if (history.path === "/overtime") {
      await page.getByRole("button", { name: "この申請を取り消す" }).click();
      await expect(page.getByText("申請を取り消しました。")).toBeVisible();
    } else {
      await page.getByRole("button", { name: /再申請/ }).click();
      await expect(page.getByText("修正内容を再申請しました。")).toBeVisible();
      await page.getByRole("button", { name: "この申請を取り消す" }).click();
      await expect(page.getByText("申請を取り消しました。")).toBeVisible();
    }
  }
  expect(problems).toEqual([]);
});

test("action center navigation and candidates follow the signed-in role", async ({ page }) => {
  await login(page, hrAdmin.email, hrAdmin.password);
  await page.goto("/action-items");
  await expect(page.getByRole("heading", { level: 1, name: "要対応", exact: true })).toBeVisible();
  const manager = await (await page.request.get("/api/action-items")).json();
  expect(manager.employees.length).toBeGreaterThan(0);
  await login(page, employee.email, employee.password);
  await page.goto("/action-items");
  await expect(page.getByRole("heading", { level: 1, name: "要対応", exact: true })).toBeVisible();
  const self = await (await page.request.get("/api/action-items")).json();
  expect(self.employees).toHaveLength(1);
  expect(
    self.items.every((item: { employeeId: string }) => item.employeeId === self.employees[0].id),
  ).toBe(true);
  const forbidden = await page.request.get(`/api/action-items?employeeId=${crypto.randomUUID()}`);
  expect(forbidden.status()).toBe(403);
  await login(page, approver.email, approver.password);
  await page.goto("/action-items");
  const reviewer = await (await page.request.get("/api/action-items")).json();
  expect(reviewer.items.every((item: { kind: string }) => item.kind === "overdue_approval")).toBe(
    true,
  );
});

test("action context preselects leave and absence destinations", async ({ page }) => {
  const workDate = "2026-08-07";
  const returnTo = "/action-items?month=2026-08&kind=unresolved_day";
  await login(page, hrAdmin.email, hrAdmin.password);
  const people = (await (await page.request.get("/api/employees")).json()).employees;
  const target = people.find(
    (person: { employeeNumber: string }) => person.employeeNumber === employee.employeeNumber,
  );
  expect(target).toBeTruthy();
  await page.goto(
    `/leave/reviews?employeeId=${target.id}&date=${workDate}&returnTo=${encodeURIComponent(returnTo)}`,
  );
  await expect(page.locator("#absence-employee")).toHaveValue(target.id);
  await expect(page.getByLabel("対象日")).toHaveValue(workDate);
  await page.getByRole("link", { name: "要対応一覧へ戻る" }).click();
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(returnTo);
  await page.goto(
    `/approvals/proxy?employeeId=${target.id}&date=${workDate}&kind=leave&returnTo=${encodeURIComponent(returnTo)}`,
  );
  await expect(page.getByRole("combobox", { name: "対象従業員" })).toHaveValue(target.id);
  await expect(page.getByLabel("開始日")).toHaveValue(workDate);
  await expect(page.getByLabel("終了日")).toHaveValue(workDate);
  await login(page, employee.email, employee.password);
  await page.goto(`/leave?date=${workDate}&returnTo=${encodeURIComponent(returnTo)}`);
  await expect(page.getByLabel("開始日")).toHaveValue(workDate);
  await expect(page.getByLabel("終了日")).toHaveValue(workDate);
  await page.getByRole("link", { name: "要対応一覧へ戻る" }).click();
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(returnTo);
});

test("screen guidance collapses per screen and keeps closing blockers visible", async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const workDate = "2026-10-06";
  await login(page, employee.email, employee.password);
  const openPunch = await page.request.post("/api/attendance/corrections", {
    data: {
      entries: [{ occurredAt: `${workDate}T00:00:00Z`, type: "clock_in" }],
      reason: "案内の折りたたみ検証",
      workDate,
    },
  });
  expect(openPunch.ok(), await openPunch.text()).toBe(true);
  const openPunchId = (await openPunch.json()).correction.request.id;
  await login(page, hrAdmin.email, hrAdmin.password);
  const approved = await page.request.patch(`/api/attendance/correction-reviews/${openPunchId}`, {
    data: { decision: "approve" },
  });
  expect(approved.ok(), await approved.text()).toBe(true);

  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/attendance?month=2026-10");
  const guidance = page.getByRole("region", { name: "この画面で完了すること" });
  const collapse = guidance.getByRole("button", { name: "案内を折りたたむ" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(guidance.getByRole("heading", { level: 3, name: "開始前に確認" })).toHaveCount(0);
  await collapse.focus();
  await page.keyboard.press("Enter");
  const expand = guidance.getByRole("button", { name: "案内を表示" });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expect(expand).toBeFocused();
  await expect(guidance).toContainText("完了の目安");

  await page.reload();
  await expect(
    page.getByRole("region", { name: "この画面で完了すること" }).getByRole("button", {
      name: "案内を表示",
    }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "現在の阻害要因" })).toContainText("未退勤が");

  await page.goto("/settings/users");
  await expect(
    page.getByRole("region", { name: "この画面で完了すること" }).getByRole("button", {
      name: "案内を折りたたむ",
    }),
  ).toBeVisible();

  // Choosing a status alone updates the list, its count and the URL.
  await page.goto("/attendance?month=2026-10");
  await expect(page.locator(".attendance-filters__advanced")).not.toHaveAttribute("open", "");
  const listCount = page.locator(".ui-list-header strong");
  await expect(listCount).not.toHaveText("0件中 0件を表示");
  await page.getByLabel("状態").selectOption("absence");
  await expect(page).toHaveURL(/\/attendance\?month=2026-10&status=absence$/);
  await expect(page.getByText("条件に一致する勤怠はありません")).toBeVisible();
  await page.getByLabel("状態").selectOption("open");
  await expect(page).toHaveURL(/\/attendance\?month=2026-10&status=open$/);
  await expect(listCount).not.toHaveText("0件中 0件を表示");
  const statusCells = page
    .getByRole("table", { name: "勤怠一覧" })
    .locator('td[data-label="状態"]');
  await expect(statusCells.first()).toHaveText("未退勤");
  expect(new Set(await statusCells.allTextContents())).toEqual(new Set(["未退勤"]));
  await expect(page.getByText("状態: 未退勤のみ")).toBeVisible();
  expect(problems).toEqual([]);
});

test("role changes need confirmation and the user list can be filtered", async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await login(page, hrAdmin.email, hrAdmin.password);
  const stamp = Date.now().toString(36);
  const displayName = `役割確認 ${stamp}`;
  const created = await page.request.post("/api/users", {
    data: { displayName, email: `role-check-${stamp}@example.com`, role: "employee" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const userPatches: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().includes("/api/users/")) {
      userPatches.push(request.url());
    }
  });

  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/settings/users");
  const roleSelect = page.getByLabel(`${displayName}の役割`);
  await expect(roleSelect).toHaveValue("employee");

  // Cancelling leaves the role untouched, sends nothing and returns focus to the select.
  await roleSelect.selectOption("approver");
  const roleDialog = page.getByRole("alertdialog", { name: "役割を変更しますか？" });
  await expect(roleDialog).toContainText(displayName);
  await expect(roleDialog).toContainText("従業員 → 承認者");
  await expect(roleDialog).toContainText("割り当てられた申請の審査");
  await roleDialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(roleDialog).toBeHidden();
  await expect(roleSelect).toHaveValue("employee");
  await expect(roleSelect).toBeFocused();
  expect(userPatches).toEqual([]);

  // Confirming saves the new role.
  await roleSelect.selectOption("approver");
  await roleDialog.getByRole("button", { name: "役割を変更" }).click();
  await expect(page.getByText(`${displayName}の役割を承認者に変更しました。`)).toBeVisible();
  await expect(roleSelect).toHaveValue("approver");
  expect(userPatches).toHaveLength(1);

  // Filtering by name, then by a condition with no match, then clearing.
  const listCount = page.locator(".ui-list-header strong");
  await page.getByLabel("氏名・メールアドレス").fill(stamp);
  await expect(listCount).toHaveText(/件中 1件を表示$/);
  await expect(page.getByText(`氏名・メール: ${stamp}`)).toBeVisible();
  await page.locator("#user-filter-status").selectOption("disabled");
  await expect(page.getByText("条件に一致する利用者はいません")).toBeVisible();
  await page.getByRole("button", { name: "条件を解除して全員を表示" }).click();
  await expect(page.getByLabel("氏名・メールアドレス")).toHaveValue("");
  await expect(roleSelect).toBeVisible();
  await page.setViewportSize({ height: 720, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v010-users-mobile.png" });
  expect(problems).toEqual([]);
});

test("audit log reads in business terms and can be narrowed by name", async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, owner.email, owner.password);
  await page.goto("/audit");
  await expect(page.getByRole("heading", { level: 1, name: "監査ログ" })).toBeVisible();

  const form = page.getByRole("form", { name: "監査ログの検索条件" });
  await expect(form.locator("details[open]")).toHaveCount(0);
  await expect(
    form.locator("#audit-action").locator("option", { hasText: "ログイン失敗" }),
  ).toHaveCount(1);
  await expect(form.getByLabel("操作者ID")).toHaveCount(0);

  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/audit?")),
    page.getByRole("button", { name: "最新ログを表示" }).click(),
  ]);
  const table = page.getByRole("table", { name: "監査ログ" });
  await expect(table).toBeVisible();
  const tableText = await table.innerText();
  expect(tableText).not.toMatch(uuidPattern);
  expect(tableText).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
  expect(tableText).not.toContain('{"');

  // Narrow by operation and actor, both chosen by name.
  await form.locator("#audit-action").selectOption({ label: "ログイン" });
  await form.locator("#audit-actor").selectOption({ label: "管理 太郎" });
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/audit?")),
    form.getByRole("button", { name: "検索" }).click(),
  ]);
  const rows = table.locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  const rowCount = await rows.count();
  for (let index = 0; index < Math.min(rowCount, 5); index += 1) {
    await expect(rows.nth(index).locator('td[data-label="操作"]')).toHaveText("ログイン");
    await expect(rows.nth(index).locator('td[data-label="操作者"]')).toHaveText("管理 太郎");
  }

  // Leave is recorded in half-day units and reads as days: the grant of 4 units is 2 days.
  await form.locator("#audit-action").selectOption({ label: "休暇残高の変更" });
  await form.locator("#audit-actor").selectOption({ label: "すべて" });
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/audit?")),
    form.getByRole("button", { name: "検索" }).click(),
  ]);
  const leaveRow = rows.filter({ hasText: "E2E年度付与" }).first();
  await leaveRow.getByText("詳細を表示").click();
  const leaveDays = leaveRow.locator(".audit-detail__list > *").filter({ hasText: "日数" });
  await expect(leaveDays).toBeVisible();
  await expect(leaveDays).toHaveText("日数2日");
  await page.setViewportSize({ height: 900, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.setViewportSize({ height: 900, width: 1440 });

  // Approval records name the target employee and lead to the approval detail.
  await form.locator("#audit-action").selectOption({ label: "承認申請の提出" });
  await form.locator("#audit-actor").selectOption({ label: "すべて" });
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/audit?")),
    form.getByRole("button", { name: "検索" }).click(),
  ]);
  const approvalRow = rows.first();
  await expect(approvalRow.locator('td[data-label="対象"]')).toContainText("承認案件");
  await approvalRow.getByText("詳細を表示").click();
  const detail = approvalRow.locator(".audit-detail__list");
  await expect(detail).toBeVisible();
  await expect(detail).toContainText("申請種別");
  expect(await detail.innerText()).not.toMatch(uuidPattern);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v0101-audit-desktop.png" });

  await page.setViewportSize({ height: 900, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v0101-audit-320.png" });

  await approvalRow.locator('td[data-label="対象"] a').click();
  await expect(page).toHaveURL(/\/approvals\/[0-9a-f-]{36}$/);
  await expect(page.locator("main h1").first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("screens open on the organization's date before 9:00 in Tokyo", async ({ page }) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await login(page, hrAdmin.email, hrAdmin.password);
  // 2027-01-01 08:00 in Tokyo; the UTC browser still shows December 31.
  await page.clock.setFixedTime(new Date("2026-12-31T23:00:00.000Z"));
  await page.getByRole("link", { name: "給与連携を開く" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "給与連携" })).toBeVisible();
  await expect(page.locator('input[type="month"]')).toHaveValue("2027-01");
  await page.setViewportSize({ height: 900, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await page.setViewportSize({ height: 900, width: 1280 });
  await login(page, employee.email, employee.password);
  const ledger = page.waitForRequest((request) => request.url().includes("/api/leave/ledger"));
  await page.locator('.employee-attention-list a[href="/leave"]').click();
  expect((await ledger).url()).toContain("asOf=2027-01-01");
  await expect(page.getByLabel("開始日")).toHaveValue("2027-01-01");
  await expect(page.getByLabel("終了日")).toHaveValue("2027-01-01");
  await page.setViewportSize({ height: 900, width: 320 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test("approval delegation keeps the times typed by the administrator", async ({ page }) => {
  // A date of its own, so repeated runs against the same data do not overlap.
  const start = new Date(
    Date.UTC(2030, 0, 1) + (Math.floor(Date.now() / 1000) % 9000) * 86_400_000,
  );
  const day = start.toISOString().slice(0, 10);
  await login(page, hrAdmin.email, hrAdmin.password);
  await page.setViewportSize({ height: 900, width: 320 });
  await page.goto("/settings/approval-delegations");
  await expect(page.locator("#departmentId option")).not.toHaveCount(1);
  await page.locator("#departmentId").selectOption({ label: "UI検証部" });
  await page.locator("#requestType").selectOption({ label: "休暇" });
  await page.locator("#originalApproverUserId").selectOption({ label: "管理 太郎" });
  await page.locator("#delegateApproverUserId").selectOption({ label: "承認 担当子" });
  await page.getByLabel("開始日時").fill(`${day}T09:00`);
  await page.getByLabel("終了日時").fill(`${day}T18:00`);
  await page.getByLabel("引継ぎ理由").fill("終日不在のため");
  await page.getByRole("button", { name: "対象件数を確認" }).click();
  await page.getByRole("button", { name: "引継ぎを保存" }).click();
  const list = page.getByRole("table", { name: "承認引継ぎ一覧" });
  await expect(list).toContainText(`${formatWorkDate(day)} 9:00〜${formatWorkDate(day)} 18:00`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await page.getByRole("button", { name: "対象件数を確認" }).click();
  await page.getByRole("button", { name: "引継ぎを保存" }).click();
  await expect(page.getByText(/既存の引継ぎ（.+ 9:00〜.+ 18:00）と重複します。/)).toBeVisible();
});

test("employee home describes today's schedule once the calendar and rule are set", async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 720, width: 320 });
  await login(page, employee.email, employee.password);
  const section = page
    .locator("section.home-section")
    .filter({ has: page.getByRole("heading", { level: 2, name: "今日の予定" }) });
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000);
  await expect(section).toContainText(formatWorkDate(today.toISOString().slice(0, 10)));
  if (today.getUTCDay() === 0 || today.getUTCDay() === 6) {
    await expect(section).toContainText("今日は休日です");
  } else {
    await expect(section).toContainText("9:00〜18:00");
    await expect(section).toContainText("8時間");
  }
  await expect(page.getByText("勤務ルールが未設定です")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v0111-home-320.png" });
  expect(problems).toEqual([]);
});

test("an employee who forgot 退勤 can start today and fix yesterday", async ({ browser, page }) => {
  const problems = collectConsoleProblems(page);
  const [today, yesterday] = [organizationDate(), organizationDate(-1)];
  await login(page, hrAdmin.email, hrAdmin.password);
  const created = await page.request.post("/api/users", {
    data: { displayName: leaver.name, email: leaver.email, role: "employee" },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { setupUrl, user } = (await created.json()) as { setupUrl: string; user: { id: string } };
  const { departments } = (await (await page.request.get("/api/departments")).json()) as {
    departments: Array<{ code: string; id: string }>;
  };
  const record = await page.request.post("/api/employees", {
    data: {
      departmentId: departments.find((department) => department.code === "UI-TEST")!.id,
      displayName: leaver.name,
      employeeNumber: leaver.employeeNumber,
      employmentType: "full_time",
      familyName: "退職",
      givenName: "予定子",
      joinedOn: yesterday,
      status: "active",
    },
  });
  expect(record.status(), await record.text()).toBe(201);
  const { employee: person } = (await record.json()) as { employee: { id: string } };
  const linked = await page.request.patch(`/api/employees/${person.id}`, {
    data: {
      contactEmail: "",
      displayName: leaver.name,
      employmentType: "full_time",
      familyName: "退職",
      givenName: "予定子",
      phoneNumber: "",
      userId: user.id,
    },
  });
  expect(linked.ok(), await linked.text()).toBe(true);
  const guest = await browser.newContext();
  await activate(guest.request, new URL(setupUrl, page.url()).href, leaver.password);
  await guest.close();

  // Yesterday was started a few minutes before midnight and never finished.
  const correct = async (times: Array<{ time: string; type: string }>) => {
    await login(page, leaver.email, leaver.password);
    const sent = await page.request.post("/api/attendance/corrections", {
      data: {
        entries: times.map(({ time, type }) => ({
          occurredAt: `${yesterday}T${time}:00+09:00`,
          type,
        })),
        reason: "退勤忘れの検証",
        workDate: yesterday,
      },
    });
    expect(sent.status(), await sent.text()).toBe(201);
    const { cases } = (await (await page.request.get("/api/requests")).json()) as {
      cases: Array<{ id: string; status: string; version: number }>;
    };
    const item = cases.find((candidate) => candidate.status === "pending")!;
    await login(page, hrAdmin.email, hrAdmin.password);
    const approved = await page.request.post(`/api/approvals/cases/${item.id}`, {
      data: { action: "approve", expectedVersion: item.version },
    });
    expect(approved.ok(), await approved.text()).toBe(true);
  };
  await correct([{ time: "23:50", type: "clock_in" }]);

  await login(page, leaver.email, leaver.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/");
  const startToday = page.getByRole("button", { name: "今日の出勤を記録する" });
  const finishYesterday = page.getByRole("button", { name: /の勤務を退勤する$/ });
  await expect(startToday).toHaveClass(/attendance-buttons__primary/);
  await expect(finishYesterday).toHaveClass(/attendance-buttons__secondary/);
  await expect(page.getByText(/の勤務に退勤の記録がありません（23:50出勤）/)).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v0113-forgotten-320.png" });

  // A page left open past midnight looks again instead of punching the wrong day.
  const punches: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/attendance/me")) {
      punches.push(request.postData() ?? "");
    }
  });
  const tomorrow = organizationDate(1);
  await page.route("**/api/attendance/me", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    body.attendance.workDate = tomorrow;
    await route.fulfill({ json: body, response });
  });
  await page.clock.setFixedTime(new Date(`${tomorrow}T09:00:00+09:00`));
  await startToday.click();
  await expect(page.getByText("日付が変わったため、打刻せずに")).toBeVisible();
  expect(punches).toEqual([]);
  await page.unrouteAll();
  await page.clock.setFixedTime(new Date());
  await page.reload();

  await startToday.click();
  await expect(page.getByRole("button", { name: "退勤する", exact: true })).toBeVisible();
  expect(punches.map((body) => JSON.parse(body))).toEqual([{ type: "clock_in", workDate: today }]);
  await expect(page.getByText(/勤務実績から修正を申請してください/)).toBeVisible();
  await page.getByRole("link", { name: /の修正を申請する$/ }).click();
  await expect(page).toHaveURL(new RegExp(`/attendance/me\\?month=${yesterday.slice(0, 7)}$`));
  await page.goto("/");
  await page.getByRole("button", { name: "退勤する", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "退勤済み" })).toBeVisible();

  await correct([
    { time: "09:00", type: "clock_in" },
    { time: "18:00", type: "clock_out" },
  ]);
  expect(problems).toEqual([]);
});

test("a termination can be registered ahead, corrected and taken back", async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const [today, tomorrow] = [organizationDate(), organizationDate(1)];
  await login(page, hrAdmin.email, hrAdmin.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/employees");
  await page.getByRole("link", { name: leaver.name }).click();
  const change = async (option: string, date: string) => {
    await page.getByLabel("変更後の状態").selectOption({ label: option });
    await page.locator("#employee-status-date").fill(date);
    await page.getByLabel("変更理由").fill("退職手続きの検証");
    await page.getByRole("button", { name: "状態を変更" }).click();
  };
  const current = page.getByText(/^現在の状態: /);
  await expect(current).toContainText("在籍");
  await change("退職", tomorrow);
  await expect(current).toContainText(`退職予定（${formatWorkDate(tomorrow)}）`);
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v0113-termination-320.png" });

  // Still on the list of people who work here.
  await page.goto("/employees");
  const row = page.getByRole("row").filter({ hasText: leaver.name });
  await expect(row).toContainText("退職予定");
  expect(await fitsViewport(page)).toBe(true);
  await row.getByRole("link", { name: leaver.name }).click();

  await change("在籍に戻す", tomorrow);
  await expect(current).toHaveText("現在の状態: 在籍。");
  await change("退職", tomorrow);
  await expect(current).toContainText("退職予定");
  await change("退職日を訂正", today);
  await expect(current).toContainText(`退職予定（${formatWorkDate(today)}）`);
  await expect(page.getByRole("table", { name: "在籍履歴" }).getByRole("row")).toHaveCount(6);

  // Someone who left stays available for requests made on their behalf.
  await page.goto("/approvals/proxy");
  await expect(
    page.getByLabel("対象従業員").getByRole("option", { name: new RegExp(leaver.name) }),
  ).toHaveText(/退職予定/);
  expect(await fitsViewport(page)).toBe(true);
  expect(problems).toEqual([]);
});

test("a lost password is replaced through a link from HR", async ({ browser, page }) => {
  const problems = collectConsoleProblems(page);
  const elsewhere = await browser.newContext();
  const oldPage = await elsewhere.newPage();
  await login(oldPage, leaver.email, leaver.password);

  await login(page, hrAdmin.email, hrAdmin.password);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/settings/users");
  const row = page.getByRole("row").filter({ hasText: leaver.email });
  await row.getByRole("button", { name: "パスワード再設定" }).click();
  const dialog = page.getByRole("alertdialog", { name: "パスワード再設定リンクを発行" });
  await expect(dialog).toContainText(leaver.name);
  await dialog.getByRole("button", { name: "リンクを発行" }).click();
  const link = page.locator("a.setup-link");
  await expect(link).toBeInViewport();
  await expect(link).toHaveText(/^https?:\/\/[^/]+\/activate\/[\w-]+$/);
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v0113-users-320.png" });
  const address = (await link.textContent())!;

  const visitor = await browser.newContext({ viewport: { height: 720, width: 320 } });
  const visitorPage = await visitor.newPage();
  await visitorPage.goto(new URL(new URL(address).pathname, page.url()).href);
  expect(await fitsViewport(visitorPage)).toBe(true);
  await visitorPage.getByLabel("パスワード（12文字以上）").fill("LeaverReplaced-2026!");
  await visitorPage.getByRole("button", { name: "設定してログイン" }).click();
  await expect(visitorPage.getByRole("heading", { level: 1, name: "今日の勤怠" })).toBeVisible();

  // The other device is signed out, and the old password no longer works.
  const session = await oldPage.request.get("/api/attendance/me");
  expect(session.status()).toBe(403);
  const oldPassword = await elsewhere.request.post("/api/auth/login", {
    data: { email: leaver.email, password: leaver.password },
    headers: { "x-forwarded-for": "192.0.2.250" },
  });
  expect(oldPassword.ok()).toBe(false);
  await elsewhere.close();
  await visitor.close();
  expect(problems).toEqual([]);
});

/** The employee of these tests, and what HR does for them through the API. */
async function employeeRecordId(page: Page) {
  const { employees } = (await (await page.request.get("/api/employees?status=all")).json()) as {
    employees: Array<{ employeeNumber: string; id: string }>;
  };
  return employees.find((item) => item.employeeNumber === employee.employeeNumber)!.id;
}

/** Approves the newest correction for the day; the reviewer is signed in already. */
async function approveCorrection(page: Page, workDate: string) {
  const { requests } = (await (
    await page.request.get("/api/attendance/correction-reviews?status=pending")
  ).json()) as { requests: Array<{ id: string; workDate: string }> };
  const pending = requests.find((item) => item.workDate === workDate);
  expect(pending).toBeTruthy();
  const approved = await page.request.patch(`/api/attendance/correction-reviews/${pending!.id}`, {
    data: { decision: "approve" },
  });
  expect(approved.ok(), await approved.text()).toBe(true);
}

/** The calendar starts when it is first activated; the tests below work on days of September. */
async function activateSeptemberCalendar(page: Page) {
  const effectiveFrom = "2026-09-01";
  const { patterns } = (await (await page.request.get("/api/calendar")).json()) as {
    patterns: Array<{ effectiveFrom: string; status: string }>;
  };
  if (patterns.some((item) => item.status === "active" && item.effectiveFrom <= effectiveFrom))
    return;
  const draft = await page.request.post("/api/calendar", {
    data: {
      action: "create_draft",
      effectiveFrom,
      fridayWorkday: true,
      mondayWorkday: true,
      thursdayWorkday: true,
      tuesdayWorkday: true,
      wednesdayWorkday: true,
    },
  });
  expect(draft.status(), await draft.text()).toBe(201);
  const { pattern } = (await draft.json()) as { pattern: { id: string } };
  const activated = await page.request.post("/api/calendar", {
    data: { action: "activate", effectiveFrom, patternId: pattern.id },
  });
  expect(activated.ok(), await activated.text()).toBe(true);
}

test("HR takes an approved leave back and requests the remaining day for the employee", async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const [first, second] = ["2026-09-14", "2026-09-15"];
  await login(page, hrAdmin.email, hrAdmin.password);
  await activateSeptemberCalendar(page);
  const employeeId = await employeeRecordId(page);
  const { leaveTypes } = (await (await page.request.get("/api/leave/types")).json()) as {
    leaveTypes: Array<{ code: string; id: string }>;
  };
  const leaveTypeId = leaveTypes.find((item) => item.code === "E2EPAID")!.id;
  const granted = await page.request.post("/api/leave/grants", {
    data: {
      action: "grant",
      employeeId,
      expiresOn: "2026-10-31",
      grantedOn: "2026-09-01",
      leaveTypeId,
      reason: "取消の検証",
      units: 6,
    },
  });
  expect(granted.ok(), await granted.text()).toBe(true);

  await login(page, employee.email, employee.password);
  const requested = await page.request.post("/api/leave/requests", {
    data: {
      action: "create",
      from: first,
      leaveTypeId,
      reason: "二日間の旅行",
      to: second,
      unit: "full_day",
    },
  });
  expect(requested.ok(), await requested.text()).toBe(true);

  await login(page, hrAdmin.email, hrAdmin.password);
  const { requests } = (await (
    await page.request.get("/api/leave/requests?status=pending")
  ).json()) as { requests: Array<{ id: string; reason: string }> };
  const leave = requests.find((item) => item.reason === "二日間の旅行")!;
  const approved = await page.request.post(`/api/leave/requests/${leave.id}`, {
    data: { action: "approve" },
  });
  expect(approved.ok(), await approved.text()).toBe(true);

  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/leave/reviews");
  await page.getByLabel("状態").selectOption("approved");
  await page
    .locator(".review-list button")
    .filter({ hasText: employee.employeeNumber })
    .first()
    .click();
  await expect(page.getByText("二日間の旅行")).toBeVisible();
  await page.getByRole("button", { name: "承認を取り消す" }).click();
  const dialog = page.getByRole("alertdialog", { name: "承認済みの休暇を取り消しますか？" });
  await expect(dialog).toContainText(formatWorkDate(first));
  await expect(dialog).toContainText(formatWorkDate(second));
  await expect(dialog).toContainText("残す日を代理申請で作り直してください");
  await expect(dialog).toContainText("戻る残高のうち2日は有効期限が切れているため");
  await expect(dialog.getByRole("button", { name: "承認を取り消す" })).toBeDisabled();
  await dialog.getByLabel("取消理由").fill("一日目は出社することになったため");
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ path: "/tmp/kinmu-v012-cancel-leave-320.png" });
  await dialog.getByRole("button", { name: "承認を取り消す" }).click();
  await expect(page.getByText("承認済みの休暇を取り消しました。")).toBeVisible();
  await expect(page.getByRole("note")).toContainText("取消理由: 一日目は出社することになったため");
  await expect(page.getByRole("note")).toContainText("労務 管理子");
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v012-cancelled-leave-320.png" });

  const identifier = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
  await page.goto("/leave/manage");
  const ledger = page.getByRole("table", { name: "休暇台帳" });
  await expect(ledger).toContainText("休暇申請の承認");
  await expect(ledger).toContainText("承認済み休暇の取消");
  await expect(ledger).toContainText("取消の検証");
  expect(await ledger.innerText()).not.toMatch(identifier);
  expect(await fitsViewport(page)).toBe(true);

  await page.goto(`/approvals/proxy?employeeId=${employeeId}&date=${second}&kind=leave`);
  await expect(page.getByRole("combobox", { name: "対象従業員" })).toHaveValue(employeeId);
  await page.getByLabel("代理作成理由").fill("二日目だけ休むと連絡を受けたため");
  await page.getByLabel("休暇種別").selectOption(leaveTypeId);
  await page.getByLabel("申請理由").fill("二日目だけの旅行");
  await page.getByRole("button", { name: "通常の検証を行って代理申請" }).click();
  await expect(page.getByText(/代理理由を分けて申請を作成しました/)).toBeVisible();

  await login(page, employee.email, employee.password);
  await page.goto("/leave?view=history");
  await expect(
    page.getByText(/承認後の取消: 一日目は出社することになったため（労務 管理子/),
  ).toBeVisible();
  const ownLedger = page.getByRole("table", { name: "自分の休暇台帳" });
  await expect(ownLedger).toContainText("戻し");
  await expect(ownLedger).toContainText("休暇申請の承認");
  await expect(ownLedger).toContainText("承認済み休暇の取消");
  await expect(ownLedger).toContainText("取消の検証");
  expect(await ownLedger.innerText()).not.toMatch(identifier);
  expect(await fitsViewport(page)).toBe(true);
  await page.goto("/notifications");
  await page.getByText("承認済みの休暇申請が取り消されました").first().click();
  await expect(page).toHaveURL(/\/requests\//);
  await expect(page.getByRole("note")).toContainText("承認後に取り消されました");
  expect(await fitsViewport(page)).toBe(true);
  expect(problems).toEqual([]);
});

test("HR confirms an absence, takes it back and settles the day again", async ({ page }) => {
  const problems = collectConsoleProblems(page);
  const workDate = "2026-09-16";
  await login(page, hrAdmin.email, hrAdmin.password);
  await activateSeptemberCalendar(page);
  const employeeId = await employeeRecordId(page);
  await page.setViewportSize({ height: 720, width: 320 });
  await page.goto("/leave/reviews");
  const confirm = async (reason: string) => {
    await page.locator("#absence-employee").selectOption(employeeId);
    await page.locator("#absence-date").fill(workDate);
    await page.getByLabel("欠勤理由").fill(reason);
    await page.getByRole("button", { name: "欠勤として確定" }).click();
    await expect(page.getByText("未解決の勤務日を欠勤として確定しました。")).toBeVisible();
  };
  await confirm("連絡なし");
  await expect(page.getByLabel("欠勤理由")).toHaveValue("");
  await expect(page.locator("#absence-date")).toHaveValue("");

  await page.goto(`/attendance?month=2026-09&employeeId=${employeeId}`);
  const row = page.getByRole("row").filter({ hasText: formatDayOfMonth(workDate) });
  await expect(row).toContainText("欠勤：連絡なし");
  await row.getByRole("button", { name: /の欠勤を取り消す$/ }).click();
  const dialog = page.getByRole("alertdialog", { name: "欠勤の確定を取り消しますか？" });
  await dialog.getByLabel("取消理由").fill("出勤の連絡を見落としていたため");
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ path: "/tmp/kinmu-v012-revoke-absence-320.png" });
  await dialog.getByRole("button", { name: "欠勤を取り消す" }).click();
  await expect(page.getByText("欠勤を取り消しました。")).toBeVisible();
  await expect(row).toContainText("未解決");
  await expect(row.getByRole("button")).toHaveCount(0);
  expect(await fitsViewport(page)).toBe(true);

  await page.goto("/leave/reviews");
  await confirm("やはり欠勤");
  expect(problems).toEqual([]);
});

test("a night shift is corrected after midnight, and HR adds its break on request", async ({
  page,
}) => {
  const problems = collectConsoleProblems(page);
  const [workDate, nextDate] = ["2026-09-17", "2026-09-18"];
  await login(page, employee.email, employee.password);
  const started = await page.request.post("/api/attendance/corrections", {
    data: {
      entries: [{ occurredAt: `${workDate}T22:00:00+09:00`, type: "clock_in" }],
      reason: "夜勤の退勤忘れを作る",
      workDate,
    },
  });
  expect(started.status(), await started.text()).toBe(201);
  await login(page, hrAdmin.email, hrAdmin.password);
  await activateSeptemberCalendar(page);
  await approveCorrection(page, workDate);

  await login(page, employee.email, employee.password);
  await page.setViewportSize({ height: 720, width: 320 });
  const day = page
    .locator(".attendance-day-list article")
    .filter({ has: page.getByText(formatWorkDate(workDate), { exact: true }) });
  await page.goto("/attendance/me?month=2026-09");
  await day.getByRole("button", { name: "修正を申請" }).click();
  await expect(page.getByText(/日をまたぐ勤務は、翌日の日付で時刻を入力します/)).toBeVisible();
  await page.getByRole("button", { name: "打刻を追加" }).click();
  await page.getByLabel("2件目の種別").selectOption("clock_out");
  await page.getByLabel("2件目の時刻").fill(`${nextDate}T06:00`);
  await expect(page.getByText("退勤 翌6:00")).toBeVisible();
  await page.getByLabel("修正理由").fill("退勤ボタンを押し忘れたため");
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v012-overnight-320.png" });
  await page.getByRole("button", { name: "この内容で申請" }).click();
  await expect(page.getByText("勤怠修正を申請しました。")).toBeVisible();

  await login(page, hrAdmin.email, hrAdmin.password);
  await page.goto("/approvals?status=pending&requestType=attendance_correction");
  await page
    .getByRole("row")
    .filter({ hasText: formatWorkDate(workDate) })
    .getByRole("link", { name: /^(内容を確認して審査|詳細を確認)$/ })
    .click();
  await expect(page.getByText(/翌6:00/).first()).toBeVisible();
  await approveCorrection(page, workDate);

  // HR adds the break the employee forgot; the punches already recorded stay as they are.
  const employeeId = await employeeRecordId(page);
  await page.goto(`/approvals/proxy?employeeId=${employeeId}&date=${workDate}`);
  await expect(page.getByLabel("1件目の時刻")).toHaveValue(`${workDate}T22:00`);
  await expect(page.getByLabel("2件目の時刻")).toHaveValue(`${nextDate}T06:00`);
  await page.getByRole("button", { name: "打刻を追加" }).click();
  await page.getByLabel("3件目の時刻").fill(`${nextDate}T01:00`);
  await page.getByRole("button", { name: "打刻を追加" }).click();
  await page.getByLabel("4件目の種別").selectOption("break_end");
  await page.getByLabel("4件目の時刻").fill(`${nextDate}T02:00`);
  await page.getByLabel("代理作成理由").fill("本人から電話で依頼を受けたため");
  await page.getByLabel("申請理由").fill("休憩の打刻漏れ");
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v012-proxy-punches-320.png" });
  await page.getByRole("button", { name: "通常の検証を行って代理申請" }).click();
  await expect(page.getByText(/代理理由を分けて申請を作成しました/)).toBeVisible();
  await login(page, owner.email, owner.password);
  await approveCorrection(page, workDate);

  await login(page, employee.email, employee.password);
  await page.goto("/attendance/me?month=2026-09");
  await expect(day.getByRole("list")).toContainText(
    /出勤22:00休憩開始翌1:00休憩終了翌2:00退勤翌6:00/,
  );
  await expect(day).toContainText("7時間00分");
  // 22:00 to 5:00 without the hour of break; part of the 7 hours worked.
  await expect(day.locator("dl")).toContainText("深夜6時間00分");
  await expect(page.locator(".work-summary--prominent")).toContainText("深夜6時間00分");
  await expect(page.getByText("この月の締めには深夜時間の記録がありません。")).toHaveCount(0);
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v013-late-night-320.png" });
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v013-late-night-desktop.png" });

  await login(page, hrAdmin.email, hrAdmin.password);
  await page.goto(`/attendance?month=2026-09&employeeId=${employeeId}&date=${workDate}`);
  const row = page.getByRole("table", { name: "勤怠一覧" }).getByRole("row").nth(1);
  await expect(page.getByRole("columnheader", { exact: true, name: "深夜" })).toBeVisible();
  await expect(row.locator('td[data-label="深夜"]')).toHaveText("6:00");
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v013-attendance-desktop.png" });
  await page.setViewportSize({ height: 720, width: 320 });
  await expect(row.locator('td[data-label="深夜"]')).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v013-attendance-320.png" });

  // A month closed before v0.13.0 has no late-night record, which is not the same as 0.
  await page.route("**/api/attendance?**", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { attendance: Array<Record<string, unknown>> };
    for (const item of body.attendance) item.lateNightMinutes = null;
    await route.fulfill({ json: body, response });
  });
  await page.route("**/api/attendance/closing?**", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { closing: { period: Record<string, unknown> } };
    Object.assign(body.closing.period, {
      closedAt: "2026-10-01T00:00:00.000Z",
      closedBy: "労務 管理子",
      currentRevision: 1,
      lateNightMinutes: null,
      status: "closed",
    });
    await route.fulfill({ json: body, response });
  });
  await page.reload();
  await expect(page.getByText(/この月の締めには深夜時間の記録がありません。/)).toBeVisible();
  await expect(row.locator('td[data-label="深夜"]')).toHaveText("—");
  expect(await fitsViewport(page)).toBe(true);
  await page.unrouteAll({ behavior: "wait" });
  expect(problems).toEqual([]);
});

test("audit log exports what the search found, whatever the form shows since", async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 900, width: 1440 });
  await login(page, hrAdmin.email, hrAdmin.password);
  await page.goto("/audit");
  const form = page.getByRole("form", { name: "監査ログの検索条件" });
  const exportButton = page.getByRole("button", { name: "CSVを出力" });
  const search = async () => {
    await Promise.all([
      page.waitForResponse((response) => response.url().includes("/api/audit?")),
      form.getByRole("button", { name: "検索" }).click(),
    ]);
  };
  await expect(exportButton).toHaveCount(0);
  await form.locator("#audit-action").selectOption({ label: "ログイン" });
  await form.locator("#audit-actor").selectOption({ label: "管理 太郎" });
  await search();
  const rows = page.getByRole("table", { name: "監査ログ" }).locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  const found = await rows.count();
  await expect(page.locator(".audit-result-count")).toHaveText(`${found}件の記録`);

  // A changed field that was not searched does not change what is exported.
  await form.locator("#audit-actor").selectOption({ label: "従業員 花子" });
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  expect(download.suggestedFilename()).toBe("kinmu-audit-logs.csv");
  const lines = (await readFile(await download.path(), "utf8"))
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n")
    .map((line) => line.split(","));
  expect(lines[0]).toEqual([
    "日時",
    "操作",
    "操作者",
    "対象の種類",
    "対象",
    "従業員番号",
    "詳細",
    "操作コード",
    "対象ID",
    "記録ID",
  ]);
  expect(lines).toHaveLength(found + 1);
  for (const line of lines.slice(1)) {
    expect(line[0]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(line.slice(1, 3)).toEqual(["ログイン", "管理 太郎"]);
  }

  // The export is on record with its conditions by name.
  await form.locator("#audit-action").selectOption({ label: "CSV出力" });
  await form.locator("#audit-actor").selectOption({ label: "労務 管理子" });
  await search();
  const record = rows.first();
  await expect(record.locator('td[data-label="対象"]')).toHaveText("監査ログ");
  await record.getByText("詳細を表示").click();
  const detail = record.locator(".audit-detail__list");
  await expect(detail).toContainText("対象データ監査ログ");
  await expect(detail).toContainText("操作: ログイン");
  await expect(detail).toContainText("操作者: 管理 太郎");
  await expect(detail).toContainText(`行数${found}行`);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v014-audit-desktop.png" });

  await page.setViewportSize({ height: 720, width: 320 });
  await expect(exportButton).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);

  // Beyond the limit of the screen the notice offers the file, and a refusal is shown, not saved.
  await page.route("**/api/audit?**", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { limit: number; logs: unknown[] };
    await route.fulfill({ json: { ...body, limit: body.logs.length }, response });
  });
  await search();
  await expect(page.getByText(/件まで表示しています/)).toBeVisible();
  await expect(page.getByText(/CSVには、条件に一致する記録をすべて出力できます。/)).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v014-audit-limit-320.png" });
  const refusal = "条件に一致する記録が50,000件を超えています。期間を分けて出力してください。";
  await page.route("**/api/audit/export?**", (route) =>
    route.fulfill({ json: { error: refusal }, status: 422 }),
  );
  let downloads = 0;
  page.on("download", () => (downloads += 1));
  await exportButton.click();
  await expect(page.getByRole("alert").filter({ hasText: refusal })).toBeVisible();
  await expect(exportButton).toBeEnabled();
  expect(downloads).toBe(0);
  expect(await fitsViewport(page)).toBe(true);
  await page.unrouteAll({ behavior: "wait" });

  await form.locator("#audit-action").selectOption({ label: "初期設定完了" });
  await form.locator("#audit-actor").selectOption({ label: "従業員 花子" });
  await search();
  await expect(page.getByText("条件に一致する監査ログはありません")).toBeVisible();
  await expect(exportButton).toHaveCount(0);
  expect(problems.filter((problem) => !problem.includes("status of 422"))).toEqual([]);
});

test("attendance sheets show a month per employee and print one A4 page each", async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.setViewportSize({ height: 900, width: 1440 });
  for (const account of [employee, approver]) {
    await login(page, account.email, account.password);
    await page.goto("/reports/attendance-sheets?month=2026-09");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "出勤簿" })).toHaveCount(0);
  }

  await login(page, hrAdmin.email, hrAdmin.password);
  await page.goto("/reports");
  await page.locator("#export-month").fill("2026-09");
  await page.getByRole("link", { name: "出勤簿を開く" }).click();
  await expect(page).toHaveURL(/\/reports\/attendance-sheets\?month=2026-09$/);
  await expect(page.getByRole("heading", { level: 1, name: "出勤簿" })).toBeVisible();
  const form = page.getByRole("form", { name: "出勤簿の対象" });
  await expect(form.getByLabel("対象月")).toHaveValue("2026-09");
  await form.getByLabel("従業員").selectOption({ label: `${employee.employeeNumber} 従業員 花子` });
  await form.getByRole("button", { name: "表示" }).click();
  const sheets = page.locator(".attendance-sheet");
  await expect(sheets).toHaveCount(1);
  const sheet = page.getByRole("article", { name: "従業員 花子の出勤簿" });
  await expect(sheet).toContainText("未確定");
  await expect(sheet).toContainText("UI検証株式会社");
  await expect(sheet).toContainText("UI検証部");
  await expect(sheet.locator("tbody tr")).toHaveCount(31);
  const row = (day: string) =>
    sheet.locator("tbody tr").filter({ has: page.getByRole("rowheader", { name: day }) });
  await expect(row("17日(木)").locator("td")).toHaveText([
    "勤務",
    "22:00",
    "翌6:00",
    "1:00",
    "7:00",
    "8:00",
    "0:00",
    "6:00",
    /^修正あり/,
  ]);
  await expect(row("18日(金)").locator("td").nth(2)).toHaveText("");
  await expect(row("19日(土)").locator("td").first()).toHaveText("休日");

  // Only the sheet has the regular weight of the digits; every other screen keeps its own.
  const weights = await page.evaluate(() =>
    [...document.fonts]
      .filter((font) => font.family.includes("BIZ UDGothic"))
      .map((font) => `${font.family.replaceAll('"', "")} ${font.weight}`),
  );
  expect(new Set(weights)).toEqual(new Set(["BIZ UDGothic 700", "BIZ UDGothic Sheet 400"]));
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v014-sheet-desktop.png" });

  await page.setViewportSize({ height: 720, width: 320 });
  await expect(row("17日(木)").locator("td").nth(2)).toBeVisible();
  await expect(row("19日(土)").locator("td:visible")).toHaveText(["休日"]);
  expect(await fitsViewport(page)).toBe(true);
  await page.screenshot({ fullPage: true, path: "/tmp/kinmu-v014-sheet-320.png" });

  // Someone else's identifier finds nothing and says so.
  await page.goto(
    "/reports/attendance-sheets?month=2026-09&employeeId=00000000-0000-4000-8000-000000000000",
  );
  await expect(page.getByText("対象の記録がありません")).toBeVisible();
  await expect(page.getByRole("button", { name: "印刷" })).toHaveCount(0);
  await page.goto("/reports/attendance-sheets?month=2019-01");
  await expect(page.getByText(/条件を変えて表示してください/)).toBeVisible();
  expect(await fitsViewport(page)).toBe(true);
  await page.setViewportSize({ height: 900, width: 1440 });

  // The month closed twice earlier shows what it was closed with.
  for (let index = 1; index <= 12; index += 1) {
    const month = `2025-${String(index).padStart(2, "0")}`;
    const state = (await (
      await page.request.get(`/api/attendance/closing?month=${month}`)
    ).json()) as { closing: { period: { currentRevision: number; status: string } } };
    if (state.closing.period.status !== "closed") continue;
    await page.goto(`/reports/attendance-sheets?month=${month}`);
    await expect(sheet).toContainText(
      `締め済み（リビジョン${state.closing.period.currentRevision}）`,
    );
    await expect(sheet).toContainText("締めた人: 労務 管理子");
    await expect(sheet.getByText("未確定")).toHaveCount(0);
    await expect(row("15日").locator("td").nth(1)).toHaveText("9:00");
    await expect(row("15日").locator("td").nth(2)).toHaveText(/^18:\d{2}$/);
    break;
  }

  // Three people of a department in a month of 31 days, one of whom joined on the 14th.
  const department = await page.request.post("/api/departments", {
    data: { code: `S-${runId}`, name: `出勤簿検証部 ${runId}` },
  });
  expect(department.status(), await department.text()).toBe(201);
  const { id: departmentId } = (await department.json()).department as { id: string };
  for (const [index, joinedOn] of ["2026-01-01", "2026-01-01", "2026-10-14"].entries()) {
    const created = await page.request.post("/api/employees", {
      data: {
        contactEmail: "",
        departmentId,
        displayName: `印刷 ${index + 1}子`,
        employeeNumber: `S${index + 1}-${runId}`,
        employmentType: "full_time",
        familyName: "印刷",
        givenName: `${index + 1}子`,
        joinedOn,
        status: "active",
      },
    });
    expect(created.status(), await created.text()).toBe(201);
  }
  await page.goto("/reports/attendance-sheets?month=2026-10");
  await form.getByLabel("部署").selectOption({ label: `出勤簿検証部 ${runId}` });
  await form.getByRole("button", { name: "表示" }).click();
  await expect(sheets).toHaveCount(3);
  await expect(form.getByLabel("部署")).toHaveValue(departmentId);
  await expect(page.getByText(/^3人分の出勤簿です。/)).toBeVisible();
  await expect(sheets.nth(2).locator("tbody tr").nth(12)).toContainText("13日(火)—");
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "true");
  });
  await page.getByRole("button", { name: "印刷" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "true");

  const pdf = (
    await page.pdf({ path: "/tmp/kinmu-v014-sheets.pdf", preferCSSPageSize: true })
  ).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(3);
  for (const [, width, height] of pdf.matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)) {
    expect(Math.abs(Number(width) - 595)).toBeLessThan(2);
    expect(Math.abs(Number(height) - 842)).toBeLessThan(2);
  }

  // The printable width of A4 is below the width at which tables turn into cards on screen.
  await page.emulateMedia({ media: "print" });
  await page.setViewportSize({ height: 1000, width: 718 });
  await expect(sheets.first().getByRole("columnheader", { name: "実労働" })).toBeVisible();
  expect(
    await sheets
      .first()
      .locator("tbody tr")
      .first()
      .evaluate((node) => getComputedStyle(node).display),
  ).toBe("table-row");
  for (const hidden of [
    page.locator(".app-sidebar"),
    page.locator(".app-topbar"),
    page.locator(".app-bottom-nav"),
    page.locator(".app-route-context"),
    page.getByRole("heading", { level: 1 }),
    form,
    page.getByRole("button", { name: "印刷" }),
  ]) {
    await expect(hidden).toBeHidden();
  }
  expect(await fitsViewport(page)).toBe(true);
  await page.emulateMedia({ media: null });
  expect(problems).toEqual([]);
});
