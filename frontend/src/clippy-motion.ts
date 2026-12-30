// Motion gallery from Animation/index.html. Distances are fractions of half the model height.
const { sin, cos, abs, min, max, PI } = Math;
export type Pose = {
  shape?: number[];
  path?: number[];
  phones?: number;
  orbit?: number;
  eyeAngle?: number;
  amount?: number;
  hx?: number;
  hy?: number;
  zoom?: number;
  tip?: number;
  lift?: number;
  gaze?: number;
  up?: number;
  brow?: number;
  left?: number;
  right?: number;
  blink?: number;
  x?: number;
  bend?: number;
  wave?: number;
  phase?: number;
  tilt?: number;
  turn?: number;
  nod?: number;
};
const pulse = (t: number, center: number, width: number) =>
  abs(t - center) < width ? 0.5 + 0.5 * cos((PI * (t - center)) / width) : 0;
// Reference frame numbers use the GIFs' 100 ms timing. Ease between poses.
function ramp(t: number, a: number, b: number) {
  const u = min(1, max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}
function hold(t: number, a: number, b: number, c: number, d: number) {
  return ramp(t, a, b) - ramp(t, c, d);
}

function clip(name: string, frames: number, pose: (frame: number) => Pose, path?: number[]) {
  return { name, duration: frames * 100, pose, path };
}
export const animations = [
  clip('Closer look', 55, (t) => {
    const lean = hold(t, 12, 16, 34, 37),
      reach = hold(t, 16, 19, 31, 35);
    return {
      zoom: 1 + 0.66 * lean,
      hy: -0.22 * lean,
      hx: -0.08 * lean,
      bend: -0.13 * lean,
      blink: max(pulse(t, 30.5, 1.6), 0.67 * hold(t, 0, 1, 6, 8)),
      brow: 0.05 * lean,
      tip: reach * (0.29 + 0.12 * sin(2 * t)),
      lift: -0.37 * pulse(t, 47, 3),
      up: -0.35 * pulse(t, 47, 3),
    };
  }),
  clip(
    'Peekaboo',
    58,
    (t) => {
      const a = hold(t, 3, 9, 49, 55),
        dip = hold(t, 13, 20, 45, 51);
      return {
        amount: a,
        hy: 0.27 * a - 1.18 * dip,
        hx: 0.16 * a,
        up: 0.45 * dip,
        left: 0.12 * dip,
        right: 0.06 * dip,
        blink: pulse(t, 28, 1.2),
        zoom: 1 - 0.2 * a,
      };
    },
    [-0.7, 0.55, -0.7, -0.8, 0.72, -0.8, 0.72, 0.25, 0.94, 0.44, 0.72, 0.25, 0.72, 0.55, -0.7, 0.55],
  ),
  clip(
    'Check mark',
    45,
    (t) => {
      const a = hold(t, 5, 10, 38, 43);
      return {
        amount: a,
        hx: -0.32 * a,
        hy: -0.78 * a,
        zoom: 1 - 0.21 * a,
        blink: pulse(t, 24, 1.6),
        up: 0.13 * a,
      };
    },
    [-0.9, -0.07, -0.23, -0.84, 0.84, 0.91],
  ),
  clip('Tumble', 44, (t) => {
    const drop = hold(t, 4, 10, 22, 26),
      fly = hold(t, 24, 33, 39, 44);
    return {
      tilt: PI * 2 * ramp(t, 3, 10) + PI * 4 * ramp(t, 22, 36),
      nod: drop * 1.12,
      shape: [1 - 0.64 * fly, 1 - 0.64 * fly, -0.37 * drop + 0.59 * fly],
      x: 0.52 * fly,
      up: -0.53 * drop,
      blink: 0.42 * drop,
      turn: 2 * PI * ramp(t, 24, 35),
    };
  }),
  clip('Point right', 39, (t) => {
    const a = hold(t, 4, 10, 31, 36);
    return {
      tip: 0.49 * a,
      lift: 0.19 * a,
      gaze: 0.58 * a,
      blink: pulse(t, 13, 1.5) + pulse(t, 30, 1.7),
      right: 0.09 * a,
      bend: -0.16 * a,
    };
  }),
  clip(
    'Question mark',
    27,
    (t) => {
      const a = hold(t, 3, 8, 19, 24);
      return {
        amount: a,
        hy: 0.06 * a,
        hx: 0.32 * a,
        up: -0.6 * a,
        gaze: 0.25 * a,
        blink: 0.8 * pulse(t, 12, 1.4),
        right: 0.12 * a,
        tilt: 0.06 * a * sin(t),
      };
    },
    [
      0.26, -0.83, 0.26, -0.45, 0.15, -0.25, -0.56, 0.04, -0.79, 0.28, -0.73, 0.6, -0.39, 0.79, 0.25, 0.82,
      0.7, 0.66, 0.83, 0.4, 0.7, 0.24, 0.35, 0.22, -0.23, 0.35, -0.28, 0.55, 0.18, 0.63, 0.59, 0.49,
    ],
  ),
  clip(
    'Point left',
    37,
    (t) => {
      const a = hold(t, 3, 10, 25, 31);
      return {
        amount: a,
        gaze: -0.56 * a,
        up: -0.18 * a,
        tilt: 0.07 * a,
        blink: pulse(t, 24, 1.3),
        left: 0.12 * a,
      };
    },
    [
      -0.89, 0.03, -0.59, 0.03, -0.42, -0.04, -0.1, -0.66, 0.11, -0.84, 0.31, -0.7, 0.33, 0.48, 0.24, 0.79,
      0.05, 0.9, -0.21, 0.79, -0.31, 0.49, -0.2, -0.39, 0.04, -0.42, 0.09, 0.02,
    ],
  ),
  clip(
    'Spin flat',
    35,
    (t) => {
      const a = hold(t, 2, 8, 23, 29);
      return {
        amount: a,
        hy: -0.66 * a,
        gaze: 0.52 * a * sin(t * 0.63),
        up: -0.35 * a,
        blink: pulse(t, 21, 1.8),
        left: 0.09 * a,
      };
    },
    [
      0, 0.89, 0, 0.42, 0.15, 0.21, 0.62, 0.05, 0.86, -0.22, 0.75, -0.51, 0.37, -0.68, -0.48, -0.69, -0.84,
      -0.49, -0.84, -0.16, -0.54, 0.02, 0.29, -0.12, 0.46, -0.32, 0.29, -0.48, -0.34, -0.46,
    ],
  ),
  clip('Heavy eyelids', 131, (t) => {
    const tired = hold(t, 5, 11, 47, 54),
      wake = pulse(t, 56, 5);
    return {
      blink: 0.62 * tired + 0.93 * pulse(t, 94, 2),
      brow: -0.075 * tired + 0.095 * wake,
      up: -0.4 * tired,
      tilt: -0.16 * tired,
      hy: -0.09 * tired + 0.05 * wake,
      bend: 0.12 * tired + 0.055 * sin(t * 0.33),
      gaze: 0.21 * sin(t * 0.25),
    };
  }),
  clip('Double take', 123, (t) => {
    const glance = hold(t, 82, 89, 96, 102) - hold(t, 102, 106, 115, 121);
    const blink = hold(t, 5, 10, 18, 24) + hold(t, 39, 44, 54, 60) + pulse(t, 69, 4);
    return {
      blink: 0.7 * blink,
      hy: -0.08 * blink,
      turn: -0.82 * glance,
      gaze: -0.6 * glance,
      bend: -0.14 * glance,
      brow: 0.08 * abs(glance),
      right: 0.12 * glance - 0.05 * blink,
    };
  }),
  clip('Headphones', 68, (t) => {
    const a = hold(t, 1, 5, 61, 66),
      beat = a * sin(t * 1.55);
    return {
      phones: a,
      blink: 0.52 * a,
      brow: -0.055 * a,
      tilt: 0.08 * beat,
      shape: [1, 1 - 0.05 * abs(beat), -0.05 * abs(beat)],
      nod: 0.11 * beat,
      up: -0.28 * a,
    };
  }),
  clip('Side eye', 48, (t) => {
    const left = hold(t, 1, 4, 14, 17),
      down = hold(t, 21, 24, 34, 37),
      right = hold(t, 40, 43, 46, 48);
    return {
      gaze: 0.63 * (right - left),
      turn: 0.64 * (right - left),
      up: -0.52 * down,
      left: 0.14 * left - 0.06 * down,
      right: 0.14 * right - 0.06 * down,
      blink: 0.45 * (left + right) + 0.24 * down,
      bend: 0.19 * (right - left),
      hy: -0.085 * down,
    };
  }),
  clip(
    'Coil up',
    85,
    (t) => {
      const a = hold(t, 8, 35, 76, 84),
        coil = hold(t, 31, 73, 77, 84);
      return {
        amount: a,
        hx: 0.34 * a,
        hy: -0.31 * a - 0.3 * coil,
        tilt: -0.2 * pulse(t, 10, 8),
        eyeAngle: -1.35 * a,
        blink: pulse(t, 19, 2),
        up: -0.43 * a,
        gaze: 0.43 * coil,
        shape: [1, 1 - 0.38 * coil, -0.32 * coil],
        wave: 0.06 * a,
        phase: t * 0.75,
      };
    },
    [
      -0.9, -0.74, -0.63, -0.7, -0.45, -0.5, -0.3, 0.22, -0.18, 0.51, 0.08, 0.46, 0.29, 0.24, 0.49, -0.51,
      0.91, -0.6, 0.36, -0.66, 0.9, -0.75, 0.34, -0.82, 0.9, -0.89,
    ],
  ),
  clip(
    'Spring',
    125,
    (t) => {
      const a = hold(t, 55, 66, 115, 122),
        bounce = 0.5 + 0.5 * sin(t * 0.95);
      return {
        amount: a,
        hy: -1 * a + 0.08 * bounce * a,
        hx: 0.12 * a,
        blink: 0.72 * pulse(t, 16, 6) + 0.7 * hold(t, 37, 43, 52, 57) + pulse(t, 115, 2),
        tilt: 0.1 * sin(t * 0.4) * (1 - a),
        brow: 0.1 * a,
        up: 0.25 * a,
        zoom: 1 - 0.23 * a,
        shape: [1, 1 - 0.14 * bounce * a, -0.12 * bounce * a],
      };
    },
    [
      -0.41, -0.89, 0.33, -0.88, 0.48, -0.8, -0.31, -0.78, -0.46, -0.7, 0.3, -0.68, 0.45, -0.6, -0.28, -0.57,
      -0.42, -0.5, 0.34, -0.48,
    ],
  ),
  clip(
    'Nap',
    117,
    (t) => {
      const a = hold(t, 12, 24, 107, 115),
        awake = hold(t, 58, 66, 76, 83);
      return {
        amount: a,
        blink: max(pulse(t, 13, 3), a * (1 - awake)),
        hx: 0.23 * a,
        hy: -0.41 * a + 0.08 * awake,
        up: 0.34 * awake,
        brow: 0.12 * awake - 0.06 * a,
        zoom: 1 - 0.16 * a,
        tilt: 0.27 * a,
        shape: [1, 1 + 0.035 * a * sin(t * 0.57), -0.1 * a],
      };
    },
    [
      -0.67, -0.7, -0.24, -0.84, 0.03, -0.78, 0.12, -0.53, -0.19, -0.39, -0.6, -0.51, -0.71, -0.72, -0.37,
      -0.89, 0.37, -0.84, 0.56, -0.14, 0.35, 0.22, -0.03, 0.23, -0.18, -0.21, 0.1, -0.36, 0.41, -0.27,
    ],
  ),
  clip('Takeoff', 115, (t) => {
    const fly = hold(t, 58, 80, 93, 110),
      look = hold(t, 7, 13, 46, 55);
    return {
      turn: -0.72 * look + 2 * PI * ramp(t, 67, 97),
      gaze: -0.53 * look,
      up: 0.45 * fly,
      blink: pulse(t, 13, 2) + pulse(t, 51, 2),
      tilt: 0.24 * look + fly * sin(t * 0.39),
      shape: [1 - 0.7 * fly, 1 - 0.7 * fly, 0.62 * fly],
      x: 0.69 * fly * sin(t * 0.21),
      lift: 0.6 * look,
    };
  }),
  clip(
    'Atom',
    128,
    (t) => {
      const a = hold(t, 3, 12, 114, 124);
      return {
        amount: a,
        orbit: a,
        phase: ((t - 14) * PI) / 9,
        hy: -0.33 * a,
        hx: 0.05 * a,
        zoom: 1 - 0.26 * a,
        turn: 0.38 * sin(t * 0.36) * a,
        tilt: 2 * PI * ramp(t, 114, 123),
      };
    },
    Array.from({ length: 145 }, (_, i) => {
      const angle = (PI * min(2, Math.floor(i / 48))) / 3,
        u = (i * PI) / 24 + PI / 2;
      return [
        0.81 * cos(u) * cos(angle) - 0.24 * sin(u) * sin(angle),
        0.81 * cos(u) * sin(angle) + 0.24 * sin(u) * cos(angle),
      ];
    }).flat(),
  ),
  clip(
    'Reading',
    119,
    (t) => {
      const a = hold(t, 5, 12, 110, 118),
        scan = (t % 11) / 11;
      return {
        tilt: 0.14 * a,
        up: -0.55 * a,
        gaze: a * (0.05 + 0.55 * scan),
        nod: 0.17 * a,
        blink: max(pulse(t, 42, 2), pulse(t, 80, 2)),
        tip: 0.17 * a,
        lift: -0.33 * a,
        bend: -0.1 * a,
        hy: -0.07 * a,
        amount: a * (0.86 + 0.12 * sin(t * 0.75)),
        left: 0.07 * sin(t * 0.52) * a,
      };
    },
    [
      -0.02, -0.31, 0.21, -0.54, 0.03, -0.64, -0.14, -0.51, -0.08, 0.64, -0.16, 0.83, -0.38, 0.86, -0.5, 0.68,
      -0.42, -0.56, -0.28, -0.8, 0.08, -0.82, 0.31, -0.6, 0.47, -0.19,
    ],
  ),
];

const idleDuration = 60_000;
export const cycleDuration = animations.reduce((sum, clip) => sum + idleDuration + clip.duration, 0);

function idlePose(t: number): Pose {
  // Keep the base still and ease back to neutral before each gallery clip.
  const sway = sin((2 * PI * t) / 6000) * ramp(min(t, idleDuration - t), 0, 800);
  const blinkTime = t % 15_000;
  const blink = max(...[3200, 8700, 12_600].map((center) => hold(blinkTime, center - 90, center, center + 40, center + 150)));

  // Raise the loose end, wave twice, then lower it.
  const waveTime = t % 30_000;
  const raised = hold(waveTime, 8000, 8400, 9600, 10_000);
  const swing = sin((2 * PI * (waveTime - 8400)) / 600) * hold(waveTime, 8250, 8400, 9600, 9750);
  return {
    bend: 0.085 * sway,
    blink,
    tip: 0.28 * raised + 0.15 * swing,
    lift: 0.34 * raised,
  };
}

export function poseAtTime(elapsed: number): Pose {
  let t = elapsed % cycleDuration;
  for (const clip of animations) {
    if (t < idleDuration) return idlePose(t);
    t -= idleDuration;
    if (t < clip.duration) return { ...clip.pose(t / 100), path: clip.path };
    t -= clip.duration;
  }
  return {};
}
