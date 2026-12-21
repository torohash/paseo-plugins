# Workspace Categories のブラウザテスト

Git と Web UI 同梱の Paseo CLI を PATH に用意し、`paseo-workspace-categories/` で実行します。Paseo 0.22.1、Node.js 26 で確認しています。

```sh
npm ci
npx playwright install chromium --only-shell
npm run test:e2e
```

各テストは一時ディレクトリに HOME、PASEO_HOME、Git リポジトリを作成します。ループバックの空きポートでデーモンを起動し、このディレクトリのプラグインをインストールします。Chromium 上でプラグインを許可し、Settings → Sidebar → Sidebar view から選択します。終了時は成功・失敗にかかわらずデーモンを停止し、一時ディレクトリを削除します。

画面の表示と永続化の両方を検証するため、一時ホームの `plugin-settings/paseo-workspace-categories/categories.json` と `projects/workspaces.v2.json` を読み取ります。Paseo の保存形式が変わった場合は `paseo.ts` の読み取り箇所を確認してください。

失敗時のスクリーンショット、デーモンログ、Playwright トレースは `test-results/` に残ります。次の実行で消去されるため、再実行前に `npx playwright show-trace test-results/*/trace.zip` で操作を確認できます。
