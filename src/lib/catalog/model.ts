import type { CatalogBlock, CatalogPage } from './types';
// An offline, supervised nearest-centroid text classifier. Each row is a functional
// class with manually labeled examples. TF-IDF and class centroids are fit locally.
const training: [string, string, string, string[]][] = [
  [
    'pv',
    'PV input',
    'Identify panel voltage and current limits before sizing the input stage.',
    [
      'PV solar input photovoltaic panel solar array module STC',
      'Maximum PV string voltage photovoltaic DC input module power',
      'Recommended PV power solar module STC PV input capacity',
      'Solar panel voltage photovoltaic cells sunlight irradiance',
      'ورودی پنل خورشیدی فتوولتائیک رشته پنل تابش خورشید',
      'توان نامی ماژول خورشیدی و ولتاژ ورودی پنل',
    ],
  ],
  [
    'mppt',
    'Maximum power point tracking',
    'Model changes in the panel operating point with irradiance. Controller implementation requires additional device and control data.',
    [
      'MPPT maximum power point tracking algorithm solar tracker',
      'Independent MPP trackers per string MPPT voltage range',
      'Number of MPP trackers MPPT efficiency',
      'ردیابی نقطه بیشینه توان خورشیدی ردیاب مستقل ام پی پی تی',
      'ردیاب توان بیشینه پنل و بازه ولتاژ MPPT',
    ],
  ],
  [
    'transformer',
    'Conversion and isolation',
    'Establish the turns ratio, insulation requirements and loss budget from engineering data.',
    [
      'Transformer topology winding isolation ratio turns',
      'Isolated transformer galvanic isolation transformer core',
      'Transformer isolated windings primary secondary insulation',
      'ترانسفورماتور هسته سیم پیچی نسبت تبدیل جداسازی',
      'ترانس ایزوله اولیه ثانویه جداسازی گالوانیکی',
    ],
  ],
  [
    'ac',
    'AC interface',
    'Define the AC voltage and frequency in the behavioral model before analyzing power transfer.',
    [
      'AC output nominal voltage grid frequency grid monitoring AC inverter',
      'Single phase AC grid connection apparent output power VA',
      'Mains inverter alternating current AC grid voltage',
      'خروجی جریان متناوب برق شهر تک فاز ولتاژ شبکه فرکانس شبکه',
      'اینورتر متصل به شبکه خروجی AC',
    ],
  ],
  [
    'wifi',
    'Wireless communication',
    'Identify the protocol, antenna and radio requirements for telemetry.',
    [
      'WiFi wireless network communication monitoring WLAN 802.11',
      'Bluetooth BLE radio Zigbee wireless communication telemetry',
      'Wireless module Wi-Fi connectivity remote monitoring',
      'Bluetooth Low Energy BLE wireless Bluetooth LE monitor',
      'ارتباط بی سیم وای فای وایفای بلوتوث شبکه پایش',
      'ارسال داده بی‌سیم رادیو تله متری',
    ],
  ],
  [
    'sense',
    'Sensing and measurement',
    'Record the measured quantity, range, accuracy and sampling interval.',
    [
      'Temperature sensor humidity probe environmental pressure sensor sensing range',
      'Digital temperature thermometer accuracy humidity sensor measurement probe',
      'Light sensor illumination ambient sensor ADC measurement',
      'حسگر دما رطوبت فشار پروب سنسور اندازه گیری',
      'دماسنج دیجیتال دقت اندازه گیری بازه حسگر نور',
    ],
  ],
  [
    'display',
    'Display and indicators',
    'Verify the display interface, dimensions and status signals.',
    [
      'OLED LCD display resolution screen pixels graphical interface',
      'Indicator LED display status light screen OLED',
      'نمایشگر صفحه نمایش رزولوشن پیکسل ال سی دی',
      'چراغ نشانگر LED وضعیت صفحه نمایش OLED',
    ],
  ],
  [
    'battery',
    'Battery and charging',
    'Obtain cell limits and charging requirements before modeling the power subsystem.',
    [
      'Li-ion lithium battery rechargeable cell capacity mAh',
      'Battery charging charge current LiPo USB battery life charger',
      'Battery pack balancing BMS lithium-ion',
      'باتری لیتیومی ظرفیت میلی آمپر ساعت شارژ سلول',
      'شارژر باتری مدیریت شارژ باتری قابل شارژ',
    ],
  ],
  [
    'motor',
    'Mechanical actuator',
    'Identify the motor, rotational speed and load to model motion.',
    [
      'Motor drive speed RPM brushless BLDC stepper torque shaft',
      'Servo motor gearbox actuator rotational speed N-m',
      'DC motor rated torque rotation rpm',
      'موتور گشتاور سرعت دور در دقیقه درایو استپر',
      'سروو موتور محرک چرخش گیربکس محور',
      'موتور صنعتی گشتاور نامی موتور بر حسب نیوتن متر',
    ],
  ],
  [
    'control',
    'Processing and control',
    'Select a controller after defining timing, memory and peripheral requirements.',
    [
      'Microcontroller MCU processor firmware CPU flash RAM embedded control',
      'STM32 ATmega PIC ESP32 processor microcontroller programmable control',
      'ARM Cortex CPU clock memory controller',
      'میکروکنترلر پردازنده حافظه فلش برنامه نویسی فریمور',
      'ریزکنترلگر کنترل دیجیتال پردازشگر ساعت پردازنده',
    ],
  ],
  [
    'wired',
    'Wired communication',
    'Identify the bus, data rate and message format.',
    [
      'Wired data interface RS485 modbus UART serial baud I2C SPI',
      'Ethernet LAN USB data port CAN communication RS-485',
      'Serial bus wire UART interface bits baud rate',
      'گذرگاه سیمی سریال نرخ باد مودباس اترنت ارتباط داده',
      'درگاه USB رابط ارتباطی UART شبکه سیمی',
    ],
  ],
  [
    'power',
    'Device power supply',
    'Define the supply range and load current for the power interface.',
    [
      'DC power supply VCC supply voltage current consumption regulated input',
      'Operating supply voltage DC power adapter input VDC power draw',
      'Supply power voltage USB powered DC-DC regulator',
      'ولتاژ تغذیه منبع تغذیه آداپتور جریان مصرفی',
      'تغذیه دستگاه رگولاتور ورودی برق مستقیم',
    ],
  ],
  [
    'noise',
    '',
    '',
    [
      'Product datasheet manufacturer contact warranty manual company trademark certification',
      'Dimensions width height depth weight size shipping packaging enclosure operating temperature storage temperature',
      'Cable screw mounting hole material color plastic white housing',
      'Powerful technology future high quality professional performance brand',
      'مشخصات محصول نام شرکت آدرس گارانتی دفترچه راهنما ضمانت',
      'ابعاد وزن رنگ بدنه بسته بندی طول عرض ارتفاع نصب',
      'دمای محیط کارکرد شرایط نگهداری استاندارد تاریخ نام مدل شماره محصول',
    ],
  ],
];

const stop = new Set(
  'the and per of in up a an to with as at for no max maximum minimum data nominal rated number type range rated digital product model به تا در از که و یا با یک حداکثر حداقل مشخصات مدل دستگاه محصول'.split(
    ' ',
  ),
);
const fold = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[يى]/gu, 'ی')
    .replace(/ك/gu, 'ک')
    .replace(/[\u064b-\u065f]/gu, '')
    .replace(/wi[‐‑-]fi/gu, 'wifi');
function tokens(text: string) {
  const words = fold(text).match(/[\p{L}][\p{L}\p{N}]{1,}/gu) || [];
  return words
    .filter((w) => !stop.has(w))
    .map((w) => (/^[a-z]{4,}s$/.test(w) ? w.slice(0, -1) : w));
}
let trained: ReturnType<typeof fit> | undefined;
function fit() {
  const entries = training.flatMap(([id, , , samples]) =>
    samples.map((text) => ({ id, words: new Set(tokens(text)) })),
  );
  const documentFrequency = new Map<string, number>();
  for (const { words } of entries)
    for (const w of words) documentFrequency.set(w, 1 + (documentFrequency.get(w) || 0));
  const idf = new Map(
    [...documentFrequency].map(([w, n]) => [w, 1 + Math.log((entries.length + 1) / (n + 1))]),
  );
  const centroids = new Map<string, Map<string, number>>();
  for (const { id, words } of entries) {
    const weights = centroids.get(id) || new Map<string, number>();
    let length = 0;
    for (const w of words) length += (idf.get(w) ?? 0) ** 2;
    for (const w of words)
      weights.set(w, (weights.get(w) || 0) + (idf.get(w) ?? 0) / Math.sqrt(length));
    centroids.set(id, weights);
  }
  for (const weights of centroids.values()) {
    const length = Math.hypot(...weights.values());
    for (const [w, n] of weights) weights.set(w, n / length);
  }
  return { idf, centroids };
}
export function classifyBlocks(pages: CatalogPage[]): CatalogBlock[] {
  const { idf, centroids } = (trained ||= fit());
  const candidates = new Map<string, { score: number; page: number; evidence: string }>();
  for (const { number, text } of pages) {
    for (const row of text.split(/[\n;؛]+/u)) {
      const terms = new Set(tokens(row));
      const known = [...terms].filter((w) => idf.has(w));
      if (!known.length) continue;
      const norm = Math.hypot(...known.map((w) => idf.get(w) ?? 0));
      const scores = [];
      for (const [id, weights] of centroids) {
        const score = known.reduce(
          (sum, w) => sum + ((weights.get(w) || 0) * (idf.get(w) ?? 0)) / norm,
          0,
        );
        scores.push({ id, score });
      }
      scores.sort((a, b) => b.score - a.score);
      const [best, next] = scores;
      // Similarity is a ranking score, not a calibrated probability.
      if (best.id === 'noise' || best.score < 0.3 || best.score - next.score < 0.09) continue;
      if (!candidates.has(best.id) || candidates.get(best.id)!.score < best.score) {
        candidates.set(best.id, {
          score: best.score,
          page: number,
          evidence: row.trim().slice(0, 240),
        });
      }
    }
  }
  return training
    .filter(([id]) => candidates.has(id))
    .map(([id, title, description]) => {
      const { score, page, evidence } = candidates.get(id)!;
      return {
        id,
        title,
        description,
        source: 'proposal' as const,
        page,
        evidence,
        similarity: Math.round(score * 100) / 100,
      };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 8);
}
