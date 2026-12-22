import { createDatabaseClient } from "@/lib/db/client";
import { loadDatabaseUrl } from "@/lib/env";
import { recoverOwner, UserManagementError } from "@/lib/users";

/** Run on the server when no owner can sign in: `recover-owner.ts --email owner@example.com`. */
async function main() {
  const index = process.argv.indexOf("--email");
  const email = index < 0 ? undefined : process.argv[index + 1];
  if (!email) throw new UserManagementError("--email に所有者のメールアドレスを指定してください。");
  const client = createDatabaseClient(loadDatabaseUrl());
  try {
    const { reenabled, setupToken } = await recoverOwner(client.db, email);
    if (reenabled) console.log("無効になっていた所有者を再有効化しました。");
    console.log("48時間以内に、公開URLに続けて次のパスを開き、パスワードを設定してください。");
    console.log(`/activate/${setupToken}`);
  } finally {
    await client.close();
  }
}
void main().catch((error: unknown) => {
  console.error(
    error instanceof UserManagementError ? error.message : "設定リンクを発行できませんでした。",
  );
  process.exitCode = 1;
});
