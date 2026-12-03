import React from 'react';

export default function Footer({ calendarYear }) {
  const lusakaYear =
    calendarYear ||
    new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Lusaka' })).getFullYear();

  return (
    <footer className="zedclass-footer">
      <span>© {lusakaYear} ZEDCLASS. Every class counts.</span>
      <span><i /> Zambia <b>·</b> Africa/Lusaka (UTC+2)</span>
    </footer>
  );
}