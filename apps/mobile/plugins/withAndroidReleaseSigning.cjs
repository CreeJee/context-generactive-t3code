const { withAppBuildGradle } = require("expo/config-plugins");

const MARKER = "CONTEXT_AGENT_ANDROID_KEYSTORE_PATH";

const RELEASE_SIGNING_BLOCK = `        release {
            def keystorePath = System.getenv("${MARKER}")
            if (keystorePath) {
                storeFile file(keystorePath)
                storePassword System.getenv("CONTEXT_AGENT_ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("CONTEXT_AGENT_ANDROID_KEY_ALIAS")
                keyPassword System.getenv("CONTEXT_AGENT_ANDROID_KEY_PASSWORD")
            }
        }
`;

function applyReleaseSigning(contents) {
  if (contents.includes(MARKER)) return contents;

  const signingAnchor = "signingConfigs {\n";
  const signingIndex = contents.indexOf(signingAnchor);
  if (signingIndex === -1) {
    throw new Error(
      "withAndroidReleaseSigning: could not find signingConfigs block in android/app/build.gradle.",
    );
  }
  let next =
    contents.slice(0, signingIndex + signingAnchor.length) +
    RELEASE_SIGNING_BLOCK +
    contents.slice(signingIndex + signingAnchor.length);

  const buildTypesIndex = next.indexOf("buildTypes {");
  if (buildTypesIndex === -1) {
    throw new Error(
      "withAndroidReleaseSigning: could not find buildTypes block in android/app/build.gradle.",
    );
  }
  const releaseIndex = next.indexOf("release {", buildTypesIndex);
  if (releaseIndex === -1) {
    throw new Error(
      "withAndroidReleaseSigning: could not find buildTypes.release block in android/app/build.gradle.",
    );
  }
  const debugSigningLine = "signingConfig signingConfigs.debug";
  const lineIndex = next.indexOf(debugSigningLine, releaseIndex);
  if (lineIndex === -1) {
    throw new Error(
      "withAndroidReleaseSigning: could not find debug signingConfig in buildTypes.release.",
    );
  }
  next =
    next.slice(0, lineIndex) +
    `signingConfig (System.getenv("${MARKER}") ? signingConfigs.release : signingConfigs.debug)` +
    next.slice(lineIndex + debugSigningLine.length);

  return next;
}

module.exports = function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (nextConfig) => {
    if (nextConfig.modResults.language !== "groovy") {
      throw new Error("withAndroidReleaseSigning: android/app/build.gradle must be Groovy.");
    }
    nextConfig.modResults.contents = applyReleaseSigning(nextConfig.modResults.contents);
    return nextConfig;
  });
};
