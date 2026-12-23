import type { LayerCode } from '../../core';

/** What a new React layer starts with. */
export const NEW_REACT_CODE: LayerCode = {
  html: '',
  css: 'body {\n  display: grid;\n  place-items: center;\n  height: 100vh;\n}\n\nbutton {\n  padding: 12px 20px;\n  border: 0;\n  border-radius: 8px;\n  color: white;\n  font: 600 16px system-ui;\n}',
  js: "import { useState } from 'react';\n\ntype Props = {\n  label?: string;\n  color?: Color;\n  step?: number;\n};\n\nexport default function Counter({ label = 'Clicked', color = '#0d99ff', step = 1 }: Props) {\n  const [clicks, setClicks] = useState(0);\n  return (\n    <button style={{ background: color }} onClick={() => setClicks(clicks + step)}>\n      {label} {clicks} times\n    </button>\n  );\n}",
  react: true,
};
