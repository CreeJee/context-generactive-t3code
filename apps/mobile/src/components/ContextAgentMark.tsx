import type { ColorValue } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const ThemedCircle = withUniwind(Circle);

/** The app's mark: two context rings around the agent. It matches the rings and core layers of the app icon. */
export function ContextAgentMark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 86.82 / 100;
  const fill = { color: props.color, colorClassName: props.colorClassName, fill: "currentColor" };
  return (
    <Svg
      accessibilityLabel="Context Agent"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="18 14 86.82 100"
    >
      <ThemedPath
        d="M103.36 99.36A50 50 0 1 1 103.36 28.64A5 5 0 0 1 96.28 35.72A40 40 0 1 0 96.28 92.28A5 5 0 0 1 103.36 99.36Z"
        {...fill}
      />
      <ThemedPath
        d="M90.63 86.63A32 32 0 1 1 90.63 41.37A5 5 0 0 1 83.56 48.44A22 22 0 1 0 83.56 79.56A5 5 0 0 1 90.63 86.63Z"
        {...fill}
      />
      <ThemedCircle cx={68} cy={64} r={10} {...fill} />
    </Svg>
  );
}
