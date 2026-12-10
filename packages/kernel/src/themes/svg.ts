import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const elements = new Set('svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient stop clipPath mask text tspan title desc use symbol'.split(' '));
const attributes = new Set('id class viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points transform fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray opacity clip-path clip-rule mask gradientUnits gradientTransform offset stop-color stop-opacity font-family font-size font-weight text-anchor dominant-baseline preserveAspectRatio'.split(' '));
const reference = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
const localUrl = /^url\(#[A-Za-z_][A-Za-z0-9_.:-]*\)$/;
const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const length = new RegExp(`^(${number})(?:px)?$`);
const viewBoxPattern = new RegExp(`^\\s*(${number})[\\s,]+(${number})[\\s,]+(${number})[\\s,]+(${number})\\s*$`);

export class SvgRejected extends Error {}

/** Parse untrusted XML, then construct a new document containing only inert SVG. */
export function sanitizeSvg(input: Buffer): { svg: string; width: number; height: number } {
  if (input.length > 262_144) throw new SvgRejected('SVG превышает 256 КБ');
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    throw new SvgRejected('SVG должен быть текстом UTF-8');
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) throw new SvgRejected('DOCTYPE и сущности в SVG запрещены');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(source)) throw new SvgRejected('Некорректный XML в SVG');
  // xmldom accepts some numeric references forbidden by XML 1.0. Reject
  // them before parsing, including surrogate and out-of-Unicode values.
  for (const match of source.matchAll(/&#(x[\da-fA-F]+|\d+);/g)) {
    const code = match[1].startsWith('x') ? Number.parseInt(match[1].slice(1), 16) : Number(match[1]);
    if (!(code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff))) {
      throw new SvgRejected('Недопустимый символ XML в SVG');
    }
  }

  try {
    const parser = new DOMParser({ onError: () => { throw new SvgRejected('Некорректный XML в SVG'); } });
    const document = parser.parseFromString(source, 'image/svg+xml');
    const root = document.documentElement;
    if (!root || root.localName !== 'svg') throw new SvgRejected('Корневой элемент должен быть svg');
    for (let node = document.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3 && node.nodeValue?.trim()) throw new SvgRejected('Текст вне корня SVG запрещён');
    }

    // Validate namespaces even inside subtrees that will be discarded. Never let
    // a foreign element or aliased attribute acquire SVG semantics on output.
    const pending = [root];
    while (pending.length) {
      const element = pending.pop()!;
      if ((element.namespaceURI && element.namespaceURI !== SVG_NS) || element.prefix) {
        throw new SvgRejected('Недопустимое пространство имён SVG');
      }
      for (let i = 0; i < element.attributes.length; i++) {
        const attribute = element.attributes.item(i)!;
        if (attribute.namespaceURI === XMLNS_NS) {
          if (!((attribute.name === 'xmlns' && attribute.value === SVG_NS) || (attribute.name === 'xmlns:xlink' && attribute.value === XLINK_NS))) {
            throw new SvgRejected('Недопустимое пространство имён SVG');
          }
        } else if (attribute.namespaceURI || attribute.prefix) {
          if (attribute.namespaceURI !== XLINK_NS || attribute.prefix !== 'xlink') throw new SvgRejected('Недопустимое пространство имён SVG');
        }
      }
      for (let child = element.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1) pending.push(child as typeof root);
      }
    }

    let rawWidth: number;
    let rawHeight: number;
    if (root.hasAttribute('viewBox')) {
      const match = viewBoxPattern.exec(root.getAttribute('viewBox')!);
      if (!match || match.slice(1).some((value) => !Number.isFinite(Number(value)))) throw new SvgRejected('Некорректный viewBox SVG');
      rawWidth = Number(match[3]);
      rawHeight = Number(match[4]);
    } else {
      const width = length.exec(root.getAttribute('width')?.trim() ?? '');
      const height = length.exec(root.getAttribute('height')?.trim() ?? '');
      if (!width || !height) throw new SvgRejected('У SVG должны быть viewBox или ширина и высота');
      rawWidth = Number(width[1]);
      rawHeight = Number(height[1]);
    }
    if (![rawWidth, rawHeight].every((value) => Number.isFinite(value) && value >= 1 && value <= 4096)) throw new SvgRejected('Размеры SVG должны быть от 1 до 4096');

    const output = document.implementation.createDocument(SVG_NS, 'svg', null);
    const safeRoot = output.documentElement!;
    safeRoot.setAttributeNS(XMLNS_NS, 'xmlns', SVG_NS);
    const queue = [{ from: root, to: safeRoot }];
    while (queue.length) {
      const { from, to } = queue.pop()!;
      for (let i = 0; i < from.attributes.length; i++) {
        const attribute = from.attributes.item(i)!;
        const name = attribute.name;
        const value = attribute.value;
        if (name === 'href' || name === 'xlink:href') {
          if (reference.test(value)) {
            if (name === 'xlink:href') to.setAttributeNS(XLINK_NS, name, value);
            else to.setAttribute(name, value);
          }
          continue;
        }
        if (attribute.namespaceURI || !attributes.has(name)) continue;
        if (['fill', 'stroke', 'clip-path', 'mask', 'stop-color'].includes(name)) {
          // A positive value grammar excludes CSS escapes/comments as well as
          // external URLs, rather than attempting to detect their spellings.
          const color = /^(?:#[\da-fA-F]{3,8}|[A-Za-z]+|(?:rgb|rgba|hsl|hsla)\([\d\s.,%+\/-]+\))$/;
          if (!localUrl.test(value) && !color.test(value)) continue;
          if ((name === 'clip-path' || name === 'mask') && value !== 'none' && !localUrl.test(value)) continue;
        }
        to.setAttribute(name, value);
      }
      for (let child = from.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1) {
          const element = child as typeof root;
          if (!element.localName || !elements.has(element.localName)) continue;
          const safe = output.createElementNS(SVG_NS, element.localName);
          to.appendChild(safe);
          queue.push({ from: element, to: safe });
        } else if (child.nodeType === 3 || child.nodeType === 4) {
          to.appendChild(output.createTextNode(child.nodeValue ?? ''));
        }
      }
    }
    return { svg: new XMLSerializer().serializeToString(output), width: Math.ceil(rawWidth), height: Math.ceil(rawHeight) };
  } catch (error) {
    if (error instanceof SvgRejected) throw error;
    throw new SvgRejected('Некорректный XML в SVG');
  }
}
