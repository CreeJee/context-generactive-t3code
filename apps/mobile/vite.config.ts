import * as NodeURL from "node:url";
import { defineConfig, normalizePath } from "vite-plus";
import "vite-plus/test/config";
import { testWorkerLimit } from "../../packages/shared/src/testing/workerLimit.ts";
import { cliTestFiles } from "../../scripts/lib/cli-test-files.ts";

const reactTests = [
  "src/features/browser/LocalPreviewRouteScreen.test.tsx",
  "src/features/settings/ReadAloudSection.test.tsx",
  "src/features/threads/contextAgent/ContextAgentBoardSheet.test.tsx",
  "src/features/threads/ThreadGuestShareSheet.test.tsx",
  "src/features/threads/useSubmitAfterNativeImages.test.tsx",
  "src/features/threads/useHandoffProject.test.tsx",
  "src/features/threads/git/GitBranchesSheet.test.tsx",
  "src/features/threads/git/GitConfirmSheet.test.tsx",
  "src/features/threads/git/GitCommitSheet.test.tsx",
  "src/features/threads/new-task-flow-provider.test.tsx",
  "src/features/layout/workspace/workspace-tabs-state.test.ts",
  "src/state/use-thread-pr.demand.test.tsx",
  "src/features/threads/git/GitBranchesSheet.occupancy.test.tsx",
  "src/features/threads/git/GitBranchesSheet.pagination.test.tsx",
  "src/features/files/useFileTreeEntries.test.tsx",
  "src/features/files/source-file-document.test.ts",
  "src/features/projects/AddProjectScreen.test.ts",
  "src/lib/useMediaVideoPlayback.test.tsx",
  "src/features/pull-requests/usePullRequestEnvironmentFallback.test.tsx",
  "src/lib/filePreview.test.ts",
  "src/features/threads/thread-inspector-navigation.test.tsx",
  "src/features/diffs/nativeReviewDiffSurface.test.tsx",
  "src/features/pull-requests/usePullRequestDiff.test.tsx",
  "src/components/ui/Dialog.android.test.tsx",
  "src/features/pull-requests/usePullRequestList.test.tsx",
  "src/features/pull-requests/PullRequestInlineCommentScreen.test.tsx",
  "src/components/ui/AppBar.android.test.tsx",
  "src/components/ui/AppBar.test.tsx",
  "src/components/ui/SearchField.test.tsx",
  "src/features/files/ZipArchiveView.test.tsx",
  "src/features/files/WorkspaceFileWebPreview.test.tsx",
  "src/features/pull-requests/guide/useReviewGuide.test.tsx",
  "src/features/settings/SettingsServerControlsRouteScreen.test.tsx",
  "src/features/settings/SettingsScheduledTasksRouteScreen.test.tsx",
  "src/features/settings/components/BranchNamingSettings.test.tsx",
  "src/features/threads/ThreadMarkdownImage.test.tsx",
  "src/components/ui/FilePreviewSession.test.tsx",
  "src/features/threads/UsageLimitRecoveryCard.test.tsx",
  "src/features/threads/NewTaskDraftRouteScreen.test.tsx",
  "src/native/NativeHeaderToolbar.test.tsx",
  "src/components/ComposerEditor.ios.test.tsx",
  "src/native/V5StackHeader.ios.test.tsx",
  "src/native/createV5StackNavigator.ios.test.tsx",
  "src/native/useRetryingImageSource.test.tsx",
  "src/state/queries.debounce.test.tsx",
  "src/state/use-vcs-action-state.test.tsx",
  "src/features/terminal/useTerminalExitNavigation.test.tsx",
  "src/features/threads/use-composer-command-menu.select.test.tsx",
  "src/features/threads/ThreadScreenHost.test.tsx",
  "src/features/threads/useThreadList.test.tsx",
  "src/features/home/home-route-visibility.test.tsx",
  "src/features/connection/ConnectionsNewRouteScreen.test.tsx",
  "src/features/devices/device-stream.browser.test.ts",
  "src/features/keyboard/keyboardControllerState.test.tsx",
  "src/widgets/SubscriptionUsageCoordinator.test.tsx",
];

const sourceRoot = `${normalizePath(NodeURL.fileURLToPath(new URL("./src", import.meta.url)))}/`;
const testPlatform = process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios";
const reactCompilerCodeFilter = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;

let cachedTransform: typeof import("oxc-transform-react").transform | undefined;
const loadOxcTransform = async () => {
  if (cachedTransform === undefined) {
    ({ transform: cachedTransform } = await import("oxc-transform-react"));
  }
  return cachedTransform;
};

export default defineConfig(async () => {
  const isReactTest = (file: string) => reactTests.includes(file.replace(/^apps\/mobile\//, ""));
  const namedTestFiles = await cliTestFiles();
  const namesReactTest = namedTestFiles?.some(isReactTest);
  const namesUnitTest = namedTestFiles?.some((file) => !isReactTest(file));

  return {
    run: {
      tasks: {
        test: {
          command: "vp test run --project unit --project react",
          cache: {
            // Vitest reads and rewrites these caches while running otherwise unchanged tests.
            input: [
              { auto: true },
              "!**/node_modules/.vite/**",
              "!**/node_modules/.vitest-cache/**",
            ],
            output: [],
            env: ["T3_MOBILE_TEST_PLATFORM"],
            untrackedEnv: ["GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY"],
          },
        },
      },
    },
    resolve: {
      // gt-react-native loads react-native; its testing entry does not, and renders English with no provider.
      alias: [{ find: /^gt-react-native$/, replacement: "gt-react-native/testing" }],
    },
    test: {
      ...testWorkerLimit(),
      hookTimeout: 60_000,
      testTimeout: 60_000,
      projects: [
        ...(namesUnitTest === false
          ? []
          : [
              {
                extends: true,
                test: {
                  name: "unit",
                  include: ["**/*.test.{ts,tsx,mjs}"],
                  exclude: ["**/node_modules/**", ...reactTests],
                  setupFiles: [
                    "./src/i18n/testing.ts",
                    "../../packages/shared/src/testing/longTempDir.ts",
                    "../../packages/shared/src/testing/providerEnv.ts",
                    "../../packages/shared/src/testing/gitEnv.ts",
                  ],
                },
              },
            ]),
        ...(namesReactTest === false
          ? []
          : [
              {
                extends: true,
                define: {
                  "process.env.EXPO_OS": JSON.stringify(testPlatform),
                },
                plugins: [
                  {
                    name: `mobile-release-react-compiler-${testPlatform}`,
                    enforce: "pre",
                    async transform(code: string, id: string) {
                      const [filepath = id] = id.split("?");
                      if (
                        !normalizePath(filepath).startsWith(sourceRoot) ||
                        !/\.tsx?$/.test(filepath) ||
                        /\.test\.tsx?$/.test(filepath)
                      ) {
                        return;
                      }
                      const transform = await loadOxcTransform();
                      const result = await transform(filepath, code, {
                        jsx: { runtime: "automatic", development: false, refresh: false },
                        reactCompiler: reactCompilerCodeFilter.test(code) ? {} : false,
                        sourcemap: true,
                      });
                      if (result.fatal) {
                        const diagnostics = result.errors
                          .map(
                            (error) =>
                              `${error.message}${error.codeframe ? `\n${error.codeframe}` : ""}`,
                          )
                          .join("\n\n");
                        throw new Error(
                          diagnostics || `oxc-transform-react failed for ${filepath}`,
                        );
                      }
                      return { code: result.code, map: result.map };
                    },
                  },
                ],
                test: {
                  name: "react",
                  include: reactTests,
                  // Native components mock React Native and render through react-dom in these tests.
                  environment: "jsdom",
                  setupFiles: [
                    "./src/i18n/testing.ts",
                    "../../packages/shared/src/testing/providerEnv.ts",
                    "../../packages/shared/src/testing/gitEnv.ts",
                  ],
                },
              },
            ]),
      ],
    },
  };
});
