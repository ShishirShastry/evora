// Status label: a click shows the next status.

const STATUSES = [
  { name: 'Draft', fill: '#ededf1', ink: '#44444c', dot: '#8a8a94' },
  { name: 'In progress', fill: '#e3efff', ink: '#0b4f9e', dot: '#0a7cff' },
  { name: 'In review', fill: '#fff0d6', ink: '#7a4600', dot: '#e07b00' },
  { name: 'Approved', fill: '#ddf5e7', ink: '#0d5c35', dot: '#1a9e5c' },
  { name: 'Blocked', fill: '#ffe5e6', ink: '#a01f24', dot: '#e5484d' },
];

evora.widget.register('status', {
  initialState: { status: 0 },
  render({ status }) {
    const { name, fill, ink, dot } = STATUSES[status] ?? STATUSES[0];
    return {
      type: 'frame', name: 'Status label', direction: 'horizontal', padding: { vertical: 8, horizontal: 14 }, spacing: 8, align: 'center', cornerRadius: 20, fill, onClick: 'next',
      children: [{ type: 'ellipse', name: 'Dot', width: 8, height: 8, fill: dot }, { type: 'text', name: 'Status', text: name, fontSize: 14, fontWeight: 600, fill: ink }],
    };
  },
  handlers: { next: ({ status }) => ({ status: (status + 1) % STATUSES.length }) },
});
