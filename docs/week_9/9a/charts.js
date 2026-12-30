/* Aggregated timing judgments. Text counts convey everything the dot plot shows. */
(() => {
  'use strict';
  const ns = 'http://www.w3.org/2000/svg';
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function svgElement(tag, attributes) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }
  function render(target, submissions, clips) {
    target.replaceChildren();
    clips.forEach((clip, index) => {
      const marks = submissions.map(s => s.marks[index]).filter(t => Number.isFinite(t));
      const offsets = marks.map(t => window.TRPCore.offset(t, clip));
      const section = element('section');
      section.className = 'trp-distribution';
      section.append(element('h4', clips.length > 1 ? `${index + 1}. ${clip.title}` : clip.title));
      section.append(element('p', `${submissions.length} participant${submissions.length === 1 ? "" : "s"}, ${marks.length} choice${marks.length === 1 ? "" : "s"}, ${submissions.length - marks.length} without a choice.`));
      section.append(element('p', 'Each dot shows one click. Negative times are before the speaker finished the last word. Positive times are after. Darker spots mean more clicks landed together.'));
      const minimum = -Math.ceil(clip.turnEnd);
      const maximum = Math.max(0.5, Math.ceil(Math.max(clip.duration - clip.turnEnd, ...offsets)));
      const x = t => 40 + (t - minimum) / (maximum - minimum) * 520;
      const svg = svgElement('svg', { viewBox: '0 0 600 64', 'aria-hidden': 'true', class: 'trp-dot-plot' });
      svg.append(svgElement('line', { x1: 40, x2: 560, y1: 42, y2: 42, stroke: '#555' }));
      svg.append(svgElement('line', { x1: x(0), x2: x(0), y1: 12, y2: 62, stroke: '#555', 'stroke-dasharray': '4 3' }));
      for (const t of offsets) svg.append(svgElement('circle', { cx: x(t), cy: 42, r: 7, fill: '#9b0028', 'fill-opacity': 0.2 }));
      const plot = element("div"); plot.className = "trp-plot";
      plot.append(svg);
      const axis = element('div'); axis.className = 'trp-axis';
      axis.append(element('span', `${minimum.toFixed(1)} s`), element('span', `${maximum.toFixed(1)} s`));
      plot.append(axis);
      section.append(plot, element('p', 'The dashed line shows when the speaker finished the last word (0 seconds).'));
      const frequencies = new Map();
      for (const value of offsets) {
        const bin = Math.floor(value / 0.25);
        frequencies.set(bin, (frequencies.get(bin) || 0) + 1);
      }
      const details = element('details');
      details.className = 'glossary-box';
      details.append(element('summary', 'See the click counts in a table'));
      const table = element('table'); table.className = 'trp-table';
      table.append(element('caption', 'We grouped clicks by quarter seconds. Each range includes its start and leaves out its end. Empty ranges are skipped.'));
      const head = element('thead'), header = element('tr');
      for (const text of ['Click time (seconds)', 'Choices']) {
        const th = element('th', text); th.scope = 'col'; header.append(th);
      }
      head.append(header); table.append(head);
      const body = element('tbody');
      for (const [bin, count] of [...frequencies].sort((a, b) => a[0] - b[0])) {
        const row = element('tr'); row.append(element('td', `${(bin * 0.25).toFixed(2)} to ${((bin + 1) * 0.25).toFixed(2)}`), element('td', String(count))); body.append(row);
      }
      const missing = element('tr'); missing.append(element('td', 'No choice'), element('td', String(submissions.length - marks.length))); body.append(missing);
      table.append(body); details.append(table); section.append(details);
      if (clip.internalTRPNote) section.append(element('p', `${clip.internalTRPNote} Did the speaker sound finished around ${clip.internalTRP.toFixed(2)} seconds in? You might have heard it differently.`));
      section.append(element('p', 'Would you have talked over the speaker or left a gap? Remember, it takes time to click, and we didn’t record your voice.'));
      target.append(section);
    });
  }
  window.TRPCharts = { render };
})();
