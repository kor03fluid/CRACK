// 방, 점검 지점, 이상, 랜턴 부품. 방 배치는 room.toml과 같다.
// 방 좌표(cm): x는 문을 등지고 왼쪽 벽에서, y는 문이 있는 벽에서, z는 바닥에서.

export const ROOM = { w: 400, d: 300, h: 220 };

// 벽마다 표식의 [오른쪽, 위, 앞]이 방에서 어느 쪽인지 (cracktern/markers.py와 같다)
export const AXES = {
  back: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
  door: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  right: [[0, -1, 0], [0, 0, 1], [-1, 0, 0]],
  left: [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  floor: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
};

// area: 표식 가운데에서 [오른쪽, 아래, 너비, 높이]. stand: 비출 때 랜턴이 서는 곳(점검할 곳에서 본 방향과 거리)
// albedo: 설비가 빛을 되돌리는 정도. 시연의 웹캠 사진을 cracktern의 판정 코드로 재서 맞췄다. glass: 유리 덮개의 [오른쪽, 위, 벽 앞, 반지름]
export const DOOR = { id: 0, name: '출입구', wall: 'door', x: 200, y: 0, z: 130, size: 10, area: [0, 0, 10, 10], stand: { dir: [0, 1, 0], dist: 120 } };
export const POINTS = [
  { id: 1, name: '계기판', wall: 'door', x: 70, y: 0, z: 130, size: 10, area: [18, 0, 20, 20], albedo: 155, glass: [18, 3, 4.8, 8], anomalies: [],
    look: '유리 덮개가 있어 가까이서 똑바로 비추면 빛이 반사됩니다.' },
  { id: 2, name: '배전함 덮개', wall: 'left', x: 0, y: 60, z: 120, size: 10, area: [20, 0, 24, 24], albedo: 140, anomalies: ['cover_open', 'rust'],
    look: '덮개가 닫혀 있는지, 경첩 둘레에 녹이 없는지 봅니다.' },
  { id: 3, name: '밸브', wall: 'left', x: 0, y: 150, z: 120, size: 10, area: [18, 0, 20, 20], albedo: 78, anomalies: ['rust', 'water'],
    look: '손잡이와 이음매를 봅니다. 물이 새면 아래로 방울이 떨어집니다.' },
  { id: 4, name: '점검구 덮개', wall: 'left', x: 0, y: 240, z: 120, size: 10, area: [18, 0, 24, 24], albedo: 114, anomalies: ['cover_open', 'rust'],
    look: '덮개가 열린 채 남아 있지 않은지 봅니다.' },
  { id: 5, name: '배관', wall: 'back', x: 80, y: 300, z: 120, size: 10, area: [22, 0, 28, 16], albedo: 98, anomalies: ['rust', 'water'],
    look: '이음매 둘레의 녹과 물기를 봅니다.' },
  { id: 6, name: '벽', wall: 'back', x: 180, y: 300, z: 120, size: 5, area: [10, 0, 12, 10], crack: true, albedo: 94, anomalies: ['crack'],
    stand: { dir: [0, -1, 0], dist: 33 }, look: '가는 균열은 멀리서 안 보입니다. 40cm 안에서 비춰야 비춘 것으로 봅니다.' },
  { id: 7, name: '압력계', wall: 'back', x: 290, y: 300, z: 120, size: 10, area: [18, 0, 20, 20], albedo: 140, glass: [18, 1.4, 8.7, 8.1], anomalies: [],
    look: '눈금이 읽히게 비춥니다. 가까이서 똑바로 비추면 유리에 빛이 반사됩니다.' },
  { id: 8, name: '배관', wall: 'right', x: 400, y: 250, z: 120, size: 10, area: [22, 0, 28, 16], albedo: 108, anomalies: ['rust', 'water'],
    look: '문을 열고 들어오면 등 뒤가 되기 쉬운 자리입니다.' },
  { id: 9, name: '바닥 배수구', wall: 'floor', x: 330, y: 150, z: 0, size: 10, area: [0, 22, 30, 24], brightMin: 40, albedo: 72,
    anomalies: ['hole', 'water'], stand: { dir: [-0.62, 0.1, 0.9], dist: 108 }, look: '덮개가 빠지면 발이 빠지는 구멍이 됩니다. 원래 어두운 곳이라 밝기 기준을 낮췄습니다.' },
  { id: 10, name: '바닥', wall: 'floor', x: 330, y: 70, z: 0, size: 10, area: [0, 22, 30, 24], albedo: 104,
    anomalies: ['water'], stand: { dir: [-0.66, 0.12, 0.88], dist: 108 }, look: '탱크에서 샌 물이 고이는 자리입니다.' },
];
export const BY_ID = Object.fromEntries([DOOR, ...POINTS].map((p) => [p.id, p]));

// 랜턴 빛을 가리는 큰 물건 [x0, y0, z0, x1, y1, z1]. 사람도 이 안으로 못 들어간다
export const BLOCKS = [
  [112, 270, 0, 262, 300, 62],   // 펌프와 전동기
  [354, 0, 0, 400, 46, 165],     // 물탱크
  [372, 152, 0, 400, 196, 150],  // 공구함
];

// 화면에 쓰는 말과 음성 (cracktern/model.py와 같다). 균열과 녹은 단정하지 않는다
export const ANOMALIES = {
  water: { label: '물 발견', say: '물이 있습니다.', act: '새는 곳을 찾고 바닥 물기를 치웁니다.' },
  rust: { label: '녹 의심', say: '녹이 의심됩니다.', act: '녹을 긁어 깊이를 확인합니다.' },
  crack: { label: '균열 의심', say: '균열이 의심됩니다. 확인이 필요합니다.', act: '틈의 너비를 재고 사진을 남깁니다.' },
  cover_open: { label: '열린 덮개', say: '덮개가 열려 있습니다.', act: '안쪽을 확인한 뒤 덮개를 닫습니다.' },
  hole: { label: '바닥 구멍', say: '바닥에 구멍이 있습니다.', act: '가까이 가지 말고 덮개를 다시 덮습니다.' },
};

export const REASONS = { far: '너무 멀리서 비춤', outside: '점검할 곳이 화면 밖', dark: '빛이 약함', glare: '빛이 반사됨', blur: '흔들림' };

// 기획서의 시작값 (config.toml과 같다)
export const CFG = {
  hfov: 70, width: 1920, height: 1080, exposure: 1 / 120,
  maxDistance: 200, crackDistance: 40, brightMin: 60, glareMax: 0.2, sharpMin: 0.5, visibleMin: 0.8, need: 1.0, maxGap: 0.25,
  detFps: 6, window: 5, confirm: 3,
  doorGap: 3.0, doorHold: 0.8, aimDeg: 30, guideMax: 15, hintAfter: 1.0, hintRepeat: 6.0, speakMax: 3,
};

// ArUco DICT_5X5_50의 0~10번. 1이 흰 칸
export const MARKER_BITS = [
  '1010001011011001010111100', '0000111000000011011100110', '1101011110000111011011101', '1000000111001010111110111',
  '1101011101011010100100100', '1110101000000100000101101', '0110100111101011111101100', '0111000100001010001101011',
  '1000011010110000100110010', '1001100010011111110100101', '1001111001110111000000011',
];

// 랜턴 부품(cm, 랜턴 좌표: x 왼쪽, y 위, z 앞). at: 분해했을 때 움직이는 거리, mid: 이름표 선이 닿는 곳
export const PARTS = [
  { key: 'bezel', name: '렌즈 덮개', at: [0, 0, 17], mid: [0, 0, 7.5], desc: '유리와 고무 테를 잡아 줍니다. 앞을 보호하고 물이 들어가지 않게 막습니다.' },
  { key: 'reflector', name: '반사갓', at: [0, 0, 10.5], mid: [0, 0, 5.4], desc: '빛을 가운데로 모읍니다. 가운데가 밝고 가장자리로 갈수록 어두워지는 빛이 여기서 만들어집니다.' },
  { key: 'led', name: 'LED 광원', at: [0, 0, 4.5], mid: [0, 0, 2.2], desc: '랜턴 불빛입니다. 비춘 곳만 웹캠에 보이므로, 안 비춘 곳은 판정에서도 "안 비춤"이 됩니다.' },
  { key: 'body', name: '랜턴 몸통', at: [0, 0, 0], mid: [0, 0, -0.6], desc: '시중 랜턴을 그대로 씁니다. 열을 빼는 홈이 둘러 있습니다.' },
  { key: 'battery', name: '배터리', at: [0, 0, -15], mid: [0, 0, -3.4], desc: '랜턴 불빛의 전원입니다. 보드와 웹캠은 노트북에서 오는 USB 전원을 씁니다.' },
  { key: 'cap', name: '뒤 덮개', at: [0, 0, -23], mid: [0, 0, -9], desc: '배터리를 넣고 닫는 덮개입니다.' },
  { key: 'handle', name: '손잡이', at: [0, 8.5, -1], mid: [0, 10.4, 1], desc: '진동 모터가 손바닥에 바로 닿도록 손잡이 안에 넣습니다.' },
  { key: 'motor', name: '진동 모터', at: [0, 15.5, -1], mid: [0, 9.3, -1], desc: '짧게 두 번은 이상 발견, 길게 한 번은 빠진 곳 있음입니다. 빠진 곳으로 몸을 돌릴 때까지 끊어서 떨립니다.' },
  { key: 'holder', name: '웹캠 거치대', at: [-9.5, 0, 2], mid: [-9.2, -1.9, 1.8], desc: '3D 프린터로 만드는 부품입니다. 웹캠을 랜턴의 오른쪽에 붙잡아, 설비의 그림자가 왼쪽에 붙은 표식을 가리지 않게 합니다.' },
  { key: 'webcam', name: '웹캠', at: [-18, 0, 5], mid: [-9.2, 0.1, 2.2], desc: '랜턴이 비춘 장면을 찍어 노트북으로 보냅니다. 노출을 1/120초로 고정해 흔들림을 줄입니다.' },
  { key: 'esp32', name: 'ESP32 보드', at: [13, 5.5, -2], mid: [6.7, 1.6, -0.6], desc: '노트북의 신호를 받아 모터와 표시등을 움직이고, 돌아간 각도를 1초에 50번 보냅니다.' },
  { key: 'gyro', name: '자이로 (MPU6050)', at: [13, -2.5, -2], mid: [6.6, -0.8, -1.6], desc: '몸을 어느 쪽으로 얼마나 돌렸는지 잽니다. 표식이 안 보일 때도 빠진 곳의 방향을 알려 줄 수 있습니다.' },
  { key: 'lamp', name: '상태 표시등', at: [8, 11, -1], mid: [0, 9.2, 4.4], desc: '파랑은 점검 중, 노랑은 빠진 곳 있음, 흰색은 안 비춘 곳 없음, 빨강 깜빡임은 연결 고장입니다.' },
];
