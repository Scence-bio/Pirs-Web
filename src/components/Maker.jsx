/** Who made the site, as on every other site of BioDev. */
export default function Maker() {
  return (
    <footer className="maker">
      <a href="https://biio.dev" target="_blank" rel="noopener" title="biio.dev">
        <svg viewBox="0 0 64 64" width="24" height="24" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path className="maker-bracket" d="M25 17 12.5 32 25 47M39 17 51.5 32 39 47" strokeWidth="5.5" />
          <path stroke="currentColor" strokeWidth="4.6" d="M27.5 21.5C41 29 23 35 36.5 42.5" />
          <path stroke="currentColor" strokeWidth="4.6" opacity=".5" d="M36.5 21.5C23 29 41 35 27.5 42.5" />
        </svg>
        <b dir="ltr">
          Bio<span>Dev</span>
        </b>
      </a>
      <a href="https://wa.me/9647704692000" target="_blank" rel="noopener" dir="ltr">
        0770 469 2000
      </a>
    </footer>
  )
}
