// Spike B (export): can a three.js WebGPU canvas be encoded frame-exactly to MP4 with audio by
// mediabunny? A = CanvasSource on the live canvas, B = render target readback -> VideoSample.
// Every frame depends only on its index and paints that index as an 8-bit code (top and bottom
// strips), so the decoded file proves which frame sits at which timestamp.
// Open /spikes/export.html (add ?alpha to test the app's alpha: true canvas).
import {
  ALL_FORMATS,
  AudioBufferSource,
  type AudioCodec,
  BlobSource,
  BufferTarget,
  CanvasSource,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  type VideoCodec,
  type VideoEncodingConfig,
  VideoSample,
  VideoSampleSource,
  type VideoSource,
  WebMOutputFormat,
} from 'mediabunny';
import {
  abs,
  color,
  exp2,
  floor,
  fract,
  mix,
  mod,
  normalView,
  oneMinus,
  positionGeometry,
  pow,
  screenUV,
  select,
  sin,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import {
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RenderTarget,
  Scene,
  TorusKnotGeometry,
  WebGPURenderer,
} from 'three/webgpu';

const W = 1920;
const H = 1080;
const FPS = 60;
const DURATION_S = 3;
const FRAMES = FPS * DURATION_S;
const SAMPLE_RATE = 48_000;
const CLICK_S = 0.5;
/** Frame checked live and in the decoded file (t = 1.5 s). */
const PROBE_FRAME = 90;
const CODE_BITS = 8;
/** Height of each frame-code strip, as a fraction of the frame height. */
const STRIP = 0.08;
const THUMB_W = 192;
const THUMB_H = 108;
// Plan rule: bitrate = w·h·fps·0.10 bpp.
const VIDEO_QUALITY = new Quality({ bitrate: Math.round(W * H * FPS * 0.1) });
const AUDIO_QUALITY = new Quality({ bitrate: 192_000 });

interface Codecs {
  container: 'mp4' | 'webm';
  video: VideoCodec;
  audio: AudioCodec;
}

/** MP4 (avc + aac) first, WebM second, as in the plan's export rule. */
const CANDIDATES: { container: Codecs['container']; video: VideoCodec[]; audio: AudioCodec[] }[] = [
  { container: 'mp4', video: ['avc'], audio: ['aac'] },
  { container: 'webm', video: ['vp9', 'av1', 'vp8'], audio: ['opus'] },
];

interface SpikeResult {
  backend: 'webgpu' | 'webgl2';
  container: Codecs['container'];
  videoCodec: VideoCodec;
  audioCodec: AudioCodec;
  /** Full MIME with codec strings, from output.getMimeType(). */
  mimeType: string;
  bytes: number;
  /** output.start() to finalize() done. */
  elapsedMs: number;
  /** Frames per second of the render + encode loop (backpressure included). */
  renderFps: number;
  /** Video packets in the file: expect 180. */
  frames: number;
  /** Expect 3. */
  videoDurationS: number;
  /** Expect about 3 (AAC rounds up to whole 1024-sample packets). */
  audioDurationS: number;
  liveNonBlank: boolean;
  /** Frame code read right after rendering PROBE_FRAME: expect 90. */
  liveFrame: number;
  decodedNonBlank: boolean;
  /** Frame code read from the <video> preview seeked into PROBE_FRAME: expect 90. */
  decodedFrame: number;
}

/** Video sources differ per strategy; everything else in the export is shared. */
interface Strategy {
  source: VideoSource;
  /** Renders and adds one frame; returns its thumbnail when asked. */
  add(frame: number, wantThumbnail: boolean): Promise<Uint8ClampedArray | null>;
  dispose?(): void;
}

declare global {
  interface Window {
    __spike: { a: SpikeResult | null; b: SpikeResult | null };
  }
}

function required<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`Missing ${what}`);
  return value;
}

function el<T extends HTMLElement>(selector: string): T {
  return required(document.querySelector<T>(selector), selector);
}

const status = el<HTMLElement>('#status');
const preview = el<HTMLVideoElement>('#preview');
const download = el<HTMLAnchorElement>('#download');
const buttonA = el<HTMLButtonElement>('#export-a');
const buttonB = el<HTMLButtonElement>('#export-b');

const alpha = new URLSearchParams(location.search).has('alpha');
const renderer = new WebGPURenderer({
  canvas: el<HTMLCanvasElement>('#stage'),
  antialias: true,
  alpha,
});
renderer.setPixelRatio(1);
renderer.setSize(W, H, false); // fixed drawing buffer, CSS does the scaling
await renderer.init();
const backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';

// Scene: state comes only from these uniforms and the knot rotation, all set in draw().
const uTime = uniform(0);
const uFrame = uniform(0);

// Full-screen background drawn first: moving gradient, a flash on every audio click, frame code.
const backgroundMaterial = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false });
backgroundMaterial.vertexNode = vec4(positionGeometry.xy, 0, 1);
const wave = sin(screenUV.x.mul(4).add(uTime.mul(1.5)))
  .mul(0.5)
  .add(0.5);
const flash = pow(oneMinus(fract(uTime.div(CLICK_S))), 8).mul(0.6);
const bit = mod(floor(uFrame.div(exp2(floor(screenUV.x.mul(CODE_BITS))))), 2);
// Strips at both edges, so the code survives a vertical flip (WebGL readback is bottom-up).
backgroundMaterial.colorNode = select(
  abs(screenUV.y.sub(0.5)).greaterThan(0.5 - STRIP),
  vec3(bit),
  mix(color(0x1a2a6c), color(0xb21f66), wave).add(flash),
);
const background = new Mesh(new PlaneGeometry(2, 2), backgroundMaterial);
background.frustumCulled = false; // positions are already in clip space
background.renderOrder = -1;

const knotMaterial = new MeshBasicNodeMaterial();
knotMaterial.colorNode = mix(color(0x00e5ff), color(0xffd400), normalView.y.mul(0.5).add(0.5));
const knot = new Mesh(new TorusKnotGeometry(0.6, 0.2, 256, 32), knotMaterial);

const scene = new Scene();
scene.add(background, knot);
const camera = new PerspectiveCamera(45, W / H, 0.1, 100);
camera.position.z = 4;

function draw(frame: number): void {
  const t = frame / FPS;
  uTime.value = t;
  uFrame.value = frame;
  knot.rotation.set(t * 0.9, t * 1.3, 0);
  renderer.render(scene, camera);
}

/** 440 Hz stereo tone with a 2 kHz click every 0.5 s, on the same beat as the visual flash. */
function makeAudio(): AudioBuffer {
  const length = SAMPLE_RATE * DURATION_S;
  const clickEvery = SAMPLE_RATE * CLICK_S;
  const clickLength = SAMPLE_RATE * 0.01;
  const samples = new Float32Array(length);
  for (let n = 0; n < length; n++) {
    const t = n / SAMPLE_RATE;
    const sinceClick = n % clickEvery;
    const click = sinceClick < clickLength ? 1 - sinceClick / clickLength : 0;
    samples[n] =
      0.15 * Math.sin(2 * Math.PI * 440 * t) + 0.6 * click * Math.sin(2 * Math.PI * 2000 * t);
  }
  const buffer = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: SAMPLE_RATE });
  buffer.copyToChannel(samples, 0);
  buffer.copyToChannel(samples, 1);
  return buffer;
}

// Pixel probes work on small thumbnails: cheap, and the same code reads canvas, sample and video.
const probe = document.createElement('canvas');
probe.width = THUMB_W;
probe.height = THUMB_H;
const probeContext = required(probe.getContext('2d', { willReadFrequently: true }), '2D context');

function thumbnail(paint: (context: CanvasRenderingContext2D) => void): Uint8ClampedArray {
  probeContext.clearRect(0, 0, THUMB_W, THUMB_H);
  paint(probeContext);
  return probeContext.getImageData(0, 0, THUMB_W, THUMB_H).data;
}

/** True when more than half of the pixels are clearly not black. */
function isLit(rgba: Uint8ClampedArray): boolean {
  let lit = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i] ?? 0) + (rgba[i + 1] ?? 0) + (rgba[i + 2] ?? 0) > 30) lit++;
  }
  return lit > rgba.length / 8;
}

/** Reads the frame code from the middle row of the bottom strip. */
function readCode(rgba: Uint8ClampedArray): number {
  const y = Math.floor(THUMB_H * (1 - STRIP / 2));
  let code = 0;
  for (let k = 0; k < CODE_BITS; k++) {
    const x = Math.floor(((k + 0.5) / CODE_BITS) * THUMB_W);
    if ((rgba[(y * THUMB_W + x) * 4 + 1] ?? 0) > 128) code |= 1 << k;
  }
  return code;
}

// A: CanvasSource snapshots the canvas synchronously inside add(), in the same task as render(),
// so the snapshot holds this frame (the WebGPU canvas is not presented in between).
function canvasStrategy(config: VideoEncodingConfig): Strategy {
  const source = new CanvasSource(renderer.domElement, config);
  return {
    source,
    async add(frame, wantThumbnail) {
      draw(frame);
      const thumb = wantThumbnail
        ? thumbnail((c) => c.drawImage(renderer.domElement, 0, 0, THUMB_W, THUMB_H))
        : null;
      await source.add(frame / FPS, 1 / FPS);
      return thumb;
    },
  };
}

// B: the target is also set as the output target so it gets the output transform (sRGB), exactly
// like the canvas. WebGPU rows come back top-down, the order VideoFrame expects.
function readbackStrategy(config: VideoEncodingConfig): Strategy {
  const target = new RenderTarget(W, H);
  const source = new VideoSampleSource(config);
  return {
    source,
    async add(frame, wantThumbnail) {
      renderer.setOutputRenderTarget(target);
      renderer.setRenderTarget(target);
      draw(frame);
      renderer.setRenderTarget(null);
      renderer.setOutputRenderTarget(null);
      const rgba = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
      const sample = new VideoSample(rgba, {
        format: 'RGBA',
        codedWidth: W,
        codedHeight: H,
        timestamp: frame / FPS,
        duration: 1 / FPS,
      });
      try {
        const thumb = wantThumbnail
          ? thumbnail((c) => sample.draw(c, 0, 0, THUMB_W, THUMB_H))
          : null;
        await source.add(sample);
        return thumb;
      } finally {
        sample.close(); // VideoSampleSource never closes caller samples
      }
    },
    dispose: () => target.dispose(),
  };
}

async function pickCodecs(): Promise<Codecs> {
  for (const { container, video, audio } of CANDIDATES) {
    const videoCodec = await getFirstEncodableVideoCodec(video, {
      width: W,
      height: H,
      frameRate: FPS,
      quality: VIDEO_QUALITY,
    });
    const audioCodec = await getFirstEncodableAudioCodec(audio, {
      numberOfChannels: 2,
      sampleRate: SAMPLE_RATE,
      quality: AUDIO_QUALITY,
    });
    if (videoCodec && audioCodec) return { container, video: videoCodec, audio: audioCodec };
  }
  throw new Error('Neither MP4 (avc + aac) nor WebM (vp9/av1/vp8 + opus) can be encoded here.');
}

/** Reads the finished file back: frame count and track durations, straight from the container. */
async function inspect(blob: Blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const video = required(await input.getPrimaryVideoTrack(), 'video track');
    const audio = required(await input.getPrimaryAudioTrack(), 'audio track');
    return {
      frames: (await video.computePacketStats()).packetCount,
      videoDurationS: await video.computeDuration(),
      audioDurationS: await audio.computeDuration(),
    };
  } finally {
    input.dispose();
  }
}

function videoEvent(type: 'loadeddata' | 'seeked'): Promise<void> {
  return new Promise((resolve, reject) => {
    preview.addEventListener(type, () => resolve(), { once: true });
    preview.addEventListener(
      'error',
      () => reject(new Error(`<video>: ${preview.error?.message ?? 'decode error'}`)),
      { once: true },
    );
  });
}

/** Shows the file in the preview, seeks into PROBE_FRAME and thumbnails what the browser decoded. */
async function decodeProbeFrame(blob: Blob, fileName: string): Promise<Uint8ClampedArray> {
  URL.revokeObjectURL(preview.src);
  const url = URL.createObjectURL(blob);
  download.href = url;
  download.download = fileName;
  download.hidden = false;
  const loaded = videoEvent('loadeddata');
  preview.src = url;
  await loaded;
  const seeked = videoEvent('seeked');
  preview.currentTime = (PROBE_FRAME + 0.5) / FPS; // mid-frame: rounding cannot pick a neighbour
  await seeked;
  return thumbnail((c) => c.drawImage(preview, 0, 0, THUMB_W, THUMB_H));
}

async function runExport(
  label: string,
  makeStrategy: (config: VideoEncodingConfig) => Strategy,
): Promise<SpikeResult> {
  const codecs = await pickCodecs();
  const output = new Output({
    format: codecs.container === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const strategy = makeStrategy({
    codec: codecs.video,
    quality: VIDEO_QUALITY,
    keyFrameInterval: 2,
  });
  const audio = new AudioBufferSource({ codec: codecs.audio, quality: AUDIO_QUALITY });
  output.addVideoTrack(strategy.source, { frameRate: FPS }); // snaps timestamps to the 1/60 s grid
  output.addAudioTrack(audio);

  let liveThumb: Uint8ClampedArray | null = null;
  let loopMs = 0;
  const started = performance.now();
  try {
    await output.start();
    // Audio first: the muxer interleaves by timestamp and keeps the leading track's packets in RAM
    // until the other track catches up, so the small audio packets are the cheap side to hold.
    await audio.add(makeAudio());
    audio.close();
    const loopStarted = performance.now();
    for (let frame = 0; frame < FRAMES; frame++) {
      const thumb = await strategy.add(frame, frame === PROBE_FRAME);
      if (thumb) liveThumb = thumb;
      if (frame % 30 === 0) status.textContent = `${label}: frame ${frame}/${FRAMES}`;
    }
    loopMs = performance.now() - loopStarted;
    strategy.source.close();
    await output.finalize();
  } catch (error) {
    await output.cancel();
    throw error;
  } finally {
    strategy.dispose?.();
  }
  const elapsedMs = performance.now() - started;

  const blob = new Blob([required(output.target.buffer, 'output buffer')], {
    type: output.format.mimeType,
  });
  const decoded = await decodeProbeFrame(blob, `spike-${label}${output.format.fileExtension}`);
  return {
    backend,
    container: codecs.container,
    videoCodec: codecs.video,
    audioCodec: codecs.audio,
    mimeType: await output.getMimeType(),
    bytes: blob.size,
    elapsedMs: Math.round(elapsedMs),
    renderFps: Math.round(FRAMES / (loopMs / 1000)),
    ...(await inspect(blob)),
    liveNonBlank: liveThumb !== null && isLit(liveThumb),
    liveFrame: liveThumb ? readCode(liveThumb) : -1,
    decodedNonBlank: isLit(decoded),
    decodedFrame: readCode(decoded),
  };
}

window.__spike = { a: null, b: null };

async function run(key: 'a' | 'b'): Promise<void> {
  buttonA.disabled = true;
  buttonB.disabled = true;
  try {
    const result = await runExport(key, key === 'a' ? canvasStrategy : readbackStrategy);
    window.__spike[key] = result;
    status.textContent = `${key.toUpperCase()} done:\n${JSON.stringify(result, null, 2)}`;
    console.info(`spike export ${key}`, result);
  } catch (error) {
    status.textContent = `${key.toUpperCase()} failed: ${error instanceof Error ? error.message : error}`;
    console.error(error);
  } finally {
    buttonA.disabled = false;
    buttonB.disabled = false;
  }
}

buttonA.addEventListener('click', () => run('a'));
buttonB.addEventListener('click', () => run('b'));
draw(0);
buttonA.disabled = false;
buttonB.disabled = false;
status.textContent = `Ready: ${backend} backend, alpha ${alpha}, ${W}×${H} at ${FPS} fps.`;
