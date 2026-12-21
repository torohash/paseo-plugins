import { statusNames } from "./projection";
import { useEffect } from "react";
import { Animated, Easing, Platform, View } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";

// Paseo 0.22.1 exposes page colors to plugins, but draws the list on a separate
// surface. These are its built-in sidebar, hover, selected and extra-muted colors.
const surfaces: Record<string, [string, string, string, string]> = {
  "#000000": ["#000000", "#111111", "#1d1d1d", "#71717a"],
  "#ffffff": ["#f4f4f5", "#e5e5e6", "#d4d4d5", "#a1a1aa"],
  "#181b1a": ["#141716", "#1f2120", "#282a29", "#717574"],
  "#18181b": ["#131316", "#1e1e20", "#272729", "#71717a"],
  "#161820": ["#121420", "#1d1e27", "#27282f", "#6b6e82"],
  "#1f1f1e": ["#1a1918", "#232222", "#2c2b2b", "#78746f"],
  "#282c34": ["#21252d", "#2a2d33", "#32353a", "#a0a4b2"],
  "#222222": ["#222222", "#2a2a29", "#333231", "#75716a"],
};

export function sidebarColors(colors: PluginTheme["colors"]) {
  const [sidebar, hover, selected, quiet] = surfaces[colors.surface0.toLowerCase()] ?? [
    colors.surface0,
    colors.surface1,
    colors.surface2,
    colors.foregroundMuted,
  ];
  // The semantic status palette and the brighter status dot palette are paired by scheme.
  const light = colors.statusSuccess.toLowerCase() === "#3e704a";
  return {
    ...colors,
    sidebar,
    hover,
    selected,
    quiet,
    running: light ? "#268ae0" : "#5caaf6",
    needs_input: light ? "#b37824" : "#db932e",
    failed: light ? "#f12e2f" : "#f7796d",
    attention: light ? "#299f51" : "#35c264",
    done: quiet,
  };
}

type Colors = ReturnType<typeof sidebarColors>;

const dot = { width: 6, height: 6, borderRadius: 3 };
const circle = { width: 12, height: 12, borderWidth: 1.5, borderRadius: 6 };
const centered = { alignItems: "center", justifyContent: "center" } as const;

// Keep rows and collapsed project badges in phase and stop when none are visible.
const turn = new Animated.Value(0);
const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
const rotation = Animated.loop(
  Animated.timing(turn, {
    toValue: 1,
    duration: 900,
    easing: Easing.linear,
    useNativeDriver: Platform.OS !== "web",
    isInteraction: false,
  }),
);
let runningRings = 0;

function RunningRing({ color }: { color: string }) {
  useEffect(() => {
    if (++runningRings === 1) {
      rotation.reset();
      rotation.start();
    }
    return () => {
      if (--runningRings === 0) rotation.stop();
    };
  }, []);
  return (
    <View style={[centered, { width: 14, height: 14 }]}>
      <View style={[circle, { position: "absolute", borderColor: color, opacity: 0.3 }]} />
      <Animated.View
        style={[
          circle,
          {
            position: "absolute",
            borderColor: "transparent",
            borderTopColor: color,
            opacity: 0.9,
            transform: [{ rotate }],
          },
        ]}
      />
      <View style={[dot, { backgroundColor: color }]} />
    </View>
  );
}

// Eight equal dashes and gaps on the 4.25pt centreline, one dash centred at twelve.
const dash = (2 * Math.PI * 4.25) / 16;
const waiting = {
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
    <circle cx="5" cy="5" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5"
      stroke-dasharray="${dash} ${dash}" transform="rotate(-101.25 5 5)"/>
  </svg>`,
};

export function Status({
  indicator,
  colors,
  kind,
}: {
  indicator: WorkspaceIndicator;
  colors: Colors;
  kind?: string;
}) {
  if (indicator === "failed" && kind) {
    const name =
      kind === "local_checkout" ? "Monitor" : kind === "worktree" ? "FolderGit2" : "Folder";
    return (
      <View>
        <Icon name={name} size={14} color={colors.foregroundMuted} />
        <View
          style={{
            ...dot,
            position: "absolute",
            right: 0,
            bottom: 0,
            backgroundColor: colors.failed,
            borderColor: colors.surface0,
            borderWidth: 1,
          }}
        />
      </View>
    );
  }
  if (indicator === "running") return <RunningRing color={colors.running} />;
  if (indicator === "waiting") return <Icon icon={waiting} size={10} color={colors.running} />;
  if (indicator === "needs_input") {
    return (
      <View style={{ backgroundColor: colors.needs_input, borderRadius: 6 }}>
        <Icon name="CircleAlert" size={12} color={colors.surface0} />
      </View>
    );
  }
  return (
    <View
      style={[dot, { backgroundColor: colors[indicator], opacity: indicator === "done" ? 0.3 : 1 }]}
    />
  );
}

export function StatusGroupIcon({
  bucket,
  colors,
  size,
}: {
  bucket: WorkspaceIndicator;
  colors: Colors;
  size: number;
}) {
  if (bucket === "waiting") return <Icon icon={waiting} size={size} color={colors.running} />;
  const name = {
    needs_input: "CircleAlert",
    failed: "CircleX",
    running: "CircleDot",
    attention: "CircleCheck",
    done: "CircleCheck",
  }[bucket];
  return (
    <Icon
      name={name}
      size={size}
      color={bucket === "done" ? colors.foregroundMuted : colors[bucket]}
    />
  );
}

export function ProjectBadge({
  indicator,
  colors,
  backdrop,
}: {
  indicator: WorkspaceIndicator;
  colors: Colors;
  backdrop: string;
}) {
  const ring = indicator === "running" || indicator === "waiting";
  const size = ring ? 14 : 12;
  const offset = ring ? -5 : -4;
  return (
    <View
      role="status"
      accessibilityLabel={statusNames[indicator]}
      testID="project-status-badge"
      style={[
        centered,
        {
          position: "absolute",
          bottom: offset,
          right: offset,
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: backdrop,
        },
      ]}
    >
      <Status indicator={indicator} colors={colors} />
    </View>
  );
}
