export function Lake() {
  return (
    <svg viewBox="0 0 520 230" aria-label="湖畔草地" role="img">
      <rect width="520" height="230" fill="#91d5ff" />
      <circle cx="385" cy="50" r="30" fill="#fff4b8" />
      <path
        fill="#fff"
        d="M60 60q9-17 30-15a28 28 0 0154 2q25-7 31 13M285 40q6-12 15-10a15 15 0 0130 1q16-2 19 9"
      />
      <path
        fill="#74afcd"
        d="M0 120L87 68L134 92L220 45L330 102L448 56L520 90V150H0"
      />
      <path fill="#eefaff" d="M171 72L220 45L269 71L232 62L216 72L207 61Z" />
      <path fill="#478d89" d="M0 68Q100 80 210 124Q320 105 520 73V155H0" />
      <path fill="#5fcbd9" d="M0 125H520V200H0" />
      <path
        stroke="#c4ffff"
        strokeWidth="3"
        d="M140 141h80m20 17h65m45-23h40m-22 9h56m-340 12h66"
      />
      <path fill="#a0cf55" d="M0 150Q210 201 520 149V230H0" />
      <path fill="#70b44e" d="M0 216Q280 194 520 163V230H0" />
      {[15, 57, 95, 464, 500].map((x, i) => (
        <g
          key={x}
          transform={`translate(${x} 180) scale(${[1.45, 1, 0.72, 0.86, 1.4][i]})`}
        >
          <path stroke="#755339" strokeWidth="7" d="M0 0v-60" />
          <path
            fill={i % 2 ? '#36815e' : '#206555'}
            d="M0-115L-22-62H-14L-32-26H32L14-62H22Z"
          />
        </g>
      ))}
      <path fill="#ffca59" d="M290 193L329 134L392 140L427 193Z" />
      <path fill="#ec8c35" d="M329 134L369 193H290Z" />
      <path fill="#805240" d="M329 150L349 193H309Z" />
      {Array.from({ length: 55 }, (_, i) => (
        <circle
          key={i}
          cx={(i * 83) % 520}
          cy={193 + ((i * i) % 37)}
          r={(i % 3) + 1}
          fill={i % 2 ? 'white' : '#ffe55b'}
        />
      ))}
    </svg>
  )
}
