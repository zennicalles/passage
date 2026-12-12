'use client';

// The page is a sheet of paper: soft grey shades at the edges, then the paper's surface, fibres and grain.
// It sits behind everything, ignores the pointer, and its textures are drawn once on a hidden canvas.
// The home page gets the full grain; reading pages (a report, the evals) a quieter one, so it never sits behind text.
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

interface Texture { image: string; size: string }

export function Paper() {
  const quiet = usePathname() !== '/';
  const [textures, setTextures] = useState<{ grain: Texture; fibres: Texture } | null>(null);
  useEffect(() => { setTextures({ grain: drawGrain(), fibres: drawFibres() }); }, []);
  const grain = textures ? { backgroundImage: textures.grain.image, backgroundSize: textures.grain.size } : undefined;
  const fibres = textures ? { backgroundImage: textures.fibres.image, backgroundSize: textures.fibres.size } : undefined;
  return (
    <div className={quiet ? 'paper paper-quiet' : 'paper'} aria-hidden="true">
      <div className="paper-shade paper-shade-1" />
      <div className="paper-shade paper-shade-2" />
      <div className="paper-shade paper-shade-3" />
      <div className="paper-layer paper-mottle" />
      <div className="paper-layer paper-tooth" />
      <div className="paper-layer paper-fibres" style={fibres} />
      <div className="paper-layer paper-grain-deep" style={grain} />
      <div className="paper-layer paper-grain-fine" style={grain} />
      <div className="paper-layer paper-grain-corner" style={grain} />
    </div>
  );
}

/** Sharp screens have 2 or more device pixels per CSS pixel: draw finer there, but no finer than 2. */
const sharpness = () => Math.min(window.devicePixelRatio || 1, 2);

/** Film grain: a square of random grey pixels. */
function drawGrain(): Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  const pixels = context.createImageData(size, size);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grey = Math.random() * 255;
    pixels.data[i] = grey;
    pixels.data[i + 1] = grey;
    pixels.data[i + 2] = grey;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  return { image: `url(${canvas.toDataURL('image/png')})`, size: `${size / sharpness()}px` };
}

/** Paper fibres: short curved strands, mostly dark and some light, and a few specks. The tile repeats without a seam. */
function drawFibres(): Texture {
  const ratio = sharpness();
  const size = 512;
  const width = 0.6;
  const canvas = document.createElement('canvas');
  canvas.width = size * ratio;
  canvas.height = size * ratio;
  const context = canvas.getContext('2d')!;
  context.scale(ratio, ratio);
  context.lineCap = 'round';
  const everyCopy = (draw: (ox: number, oy: number) => void) => {
    for (const x of [-size, 0, size]) for (const y of [-size, 0, size]) draw(x, y);
  };
  const fibre = (dark: boolean) => {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const length = 6 + Math.pow(Math.random(), 1.6) * 30;
    const angle = Math.random() * Math.PI;
    const bend = (Math.random() - 0.5) * length * 0.7;
    const dx = Math.cos(angle) * length;
    const dy = Math.sin(angle) * length;
    context.strokeStyle = dark ? `rgba(60, 58, 54, ${0.1 + Math.random() * 0.16})` : `rgba(255, 255, 255, ${0.5 + Math.random() * 0.4})`;
    context.lineWidth = (dark ? 0.5 + Math.random() * 0.5 : 0.8 + Math.random() * 0.6) * width;
    everyCopy((ox, oy) => {
      context.beginPath();
      context.moveTo(x + ox, y + oy);
      context.quadraticCurveTo(x + ox + dx / 2 - (dy / length) * bend, y + oy + dy / 2 + (dx / length) * bend, x + ox + dx, y + oy + dy);
      context.stroke();
    });
  };
  const speck = () => {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const radius = 0.4 + Math.random() * 0.9;
    context.fillStyle = `rgba(50, 48, 44, ${0.15 + Math.random() * 0.25})`;
    everyCopy((ox, oy) => {
      context.beginPath();
      context.arc(x + ox, y + oy, radius, 0, Math.PI * 2);
      context.fill();
    });
  };
  for (let i = 0; i < 420; i++) fibre(true);
  for (let i = 0; i < 160; i++) fibre(false);
  for (let i = 0; i < 36; i++) speck();
  return { image: `url(${canvas.toDataURL('image/png')})`, size: `${size}px` };
}
