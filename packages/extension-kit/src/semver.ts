// Inputs are already validated full SemVer strings (format 1). Components may
// exceed the host's integer precision. Build metadata never affects precedence.
function parse(value: string) {
  const [base] = value.split('+', 1);
  const dash = base.indexOf('-');
  const release = dash < 0 ? base : base.slice(0, dash);
  const prerelease = dash < 0 ? [] : base.slice(dash + 1).split('.');
  return { release, numbers: release.split('.').map(BigInt), prerelease };
}

function compare(a: ReturnType<typeof parse>, b: ReturnType<typeof parse>) {
  for (let i = 0; i < 3; i++) {
    if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] < b.numbers[i] ? -1 : 1;
  }
  const left = a.prerelease;
  const right = b.prerelease;
  if (!left.length || !right.length) return right.length - left.length;
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] === right[i]) continue;
    const x = /^\d+$/.test(left[i]);
    const y = /^\d+$/.test(right[i]);
    if (x !== y) return x ? -1 : 1;
    if (x) return BigInt(left[i]) < BigInt(right[i]) ? -1 : 1;
    return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
}

export function compareVersions(a: string, b: string): number {
  return compare(parse(a), parse(b));
}

export function satisfies(version: string, range: string): boolean {
  const operator = /^[~^]/.test(range) ? range[0] : '';
  const actual = parse(version);
  const minimum = parse(range.slice(operator.length));
  const order = compare(actual, minimum);
  if (!operator) return order === 0;
  if (order < 0 || (actual.prerelease.length && actual.release !== minimum.release)) return false;
  const [major, minor] = minimum.numbers;
  if (operator === '^' && major !== 0n) return actual.numbers[0] === major;
  if (operator === '^' && minor === 0n) return actual.release === minimum.release;
  return actual.numbers[0] === major && actual.numbers[1] === minor;
}
