export function BridgeLines() {
  return (
    <svg aria-hidden="true" className="bridge-lines" viewBox="0 0 240 134" fill="none">
      <defs>
        <linearGradient id="cables" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#88caff" />
          <stop offset="1" stopColor="#357bfc" stopOpacity=".04" />
        </linearGradient>
      </defs>
      <g stroke="url(#cables)" strokeWidth="1.4">
        <path d="M-12 91Q34 78 58 25 Q130 151 202 9 Q225 58 257 70 M-10 97Q34 83 58 32Q130 157 202 16Q225 64 257 77" />
      </g>
      <g stroke="currentColor" opacity=".55">
        <path d="M-2 103L242 87M-2 107L242 91M55 129V23H61V130M199 125V7H205V124" strokeWidth="2" />
        {Array.from({ length: 24 }, (_, cableIndex) => {
          const cableX = cableIndex * 10
          const spanFraction = (cableX - 58) / 144
          const cableY =
            cableX < 58
              ? 89 - (cableX / 58) ** 2 * 61
              : cableX > 202
                ? 12 + 1.55 * (cableX - 202)
                : (1 - spanFraction) ** 2 * 25 +
                  302 * spanFraction * (1 - spanFraction) +
                  spanFraction * spanFraction * 9
          return (
            <path key={cableIndex} d={'M' + cableX + ' ' + cableY + 'V' + (103 - cableX / 15)} />
          )
        })}
      </g>
      <path
        className="data-lane"
        d="M-2 105L242 89"
        stroke="#98edff"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="13 254"
      />
      <g fill="#7ddfff">
        <circle cx="58" cy="20" r="2.6" />
        <circle cx="202" cy="4" r="2.6" />
      </g>
    </svg>
  )
}

export function PairArtwork() {
  return (
    <svg aria-hidden="true" className="pair-art" viewBox="0 0 360 180" fill="none">
      <defs>
        <linearGradient id="screen" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ceeaff" />
          <stop offset="1" stopColor="#728ffa" />
        </linearGradient>
        <linearGradient id="glass" x1="0" y1="0" x2="1" y2=".85">
          <stop stopColor="#f2fcff" />
          <stop offset="1" stopColor="#5ac9e7" />
        </linearGradient>
      </defs>
      <ellipse cx="178" cy="154" rx="142" ry="9" fill="#5486ea" opacity=".12" />
      <path
        d="M38 108C-14 26 106 -4 177 32S309 3 332 55"
        stroke="#8aaeff"
        strokeDasharray="4 6"
        strokeWidth="1.6"
      />
      <rect x="43" y="52" width="164" height="98" rx="10" fill="#132758" />
      <rect x="49" y="58" width="152" height="86" rx="6" fill="url(#screen)" />
      <path d="M49 119Q106 50 201 107V143H49Z" fill="#466ff3" />
      <path d="M49 138Q104 149 201 78V144H49Z" fill="#234ec8" />
      <path d="M27 146h196q-1 10-13 10H40q-12 0-13-10" fill="#98addd" />
      <path d="M109 146h33q-2 5-7 5h-19q-6 0-7-5" fill="#566da3" />
      <g transform="rotate(7 279 94)">
        <rect x="245" y="30" width="65" height="124" rx="13" fill="#132758" />
        <rect x="249" y="34" width="57" height="116" rx="10" fill="url(#glass)" />
        <path d="M249 118Q284 94 306 63V140Q306 150 296 150H259Q249 150 249 140" fill="#2593cf" />
        <path d="M249 135Q289 123 306 90V140Q306 150 296 150H259Q249 150 249 140" fill="#2367e3" />
        <rect x="267" y="37" width="22" height="5" rx="3" fill="#132758" />
      </g>
      <g stroke="#426ff2" strokeWidth="1.8">
        <circle cx="130" cy="24" r="4" />
        <path d="M29 52h12m-6-6v12M323 118h12m-6-6v12" />
      </g>
      <circle cx="218" cy="94" r="29" fill="#fff" />
      <path
        d="M205 88h25l-7-7m7 19h-25l7 7"
        stroke="#295cf1"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function FolderArtwork() {
  return (
    <svg aria-hidden="true" className="folder-art" viewBox="0 0 146 114" fill="none">
      <defs>
        <linearGradient id="folder" x1=".1" y1="0" x2=".88" y2="1">
          <stop stopColor="#729bff" />
          <stop offset="1" stopColor="#2455e6" />
        </linearGradient>
      </defs>
      <ellipse fill="#3a6dec" opacity=".12" cx="72" cy="100" rx="54" ry="6" />
      <path fill="#2555d7" d="M23 38q0-9 9-9h28l11 10h39q10 0 10 10v40q0 8-10 8H32q-9 0-9-9z" />
      <g transform="rotate(-12 67 50)">
        <rect x="45" y="14" width="53" height="66" rx="6" fill="#97dce9" />
      </g>
      <g transform="rotate(10 80 52)">
        <rect x="60" y="12" width="49" height="67" rx="6" fill="white" stroke="#c3d4fe" />
        <path stroke="#adc5ff" strokeWidth="4" strokeLinecap="round" d="M70 23h20m-20 9h29" />
      </g>
      <path fill="url(#folder)" d="M24 55q-1-7 7-7h86q8 0 6 8l-5 34q-1 8-10 8H37q-9 0-10-8z" />
      <path
        d="M73 85V61l-10 10m10-10l10 10"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        stroke="#7198ef"
        strokeWidth="2"
        strokeLinecap="round"
        d="M9 63h9m-4.5-4.5v9M117 26h11m-5.5-5.5v11"
      />
      <circle cx="26" cy="17" r="3" stroke="#69cbe1" strokeWidth="2" />
    </svg>
  )
}
