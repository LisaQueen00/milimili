import { useEffect,useState } from 'react'
import { watchAvatar } from '../lib/api/avatar'
const colors = [
  '#bcd9fa',
  '#ffdbbd',
  '#b9dfd9',
  '#f9c9d9',
  '#e1d5fa',
  '#c6e2fc',
  '#fcdcb2',
  '#cbdebc',
  '#f8d492',
]
function avatarIndex(userId: string): number {
  let hash = 0

  for (const char of userId) {
    hash = (Math.imul(31, hash) + char.charCodeAt(0)) | 0
  }

  return (hash >>> 0) % 9
}

export function Avatar({
  userId,
  size = 42,
}: {
  userId: string
  size?: number
}) {
  const [photo,setPhoto]=useState<{id:string;url?:string}>()
  useEffect(()=>watchAvatar(userId,url=>setPhoto({id:userId,url})),[userId])
  if(photo?.id===userId && photo.url)return <img src={photo.url} alt="" width={size} height={size}
    style={{width:size,height:size}} className="shrink-0 rounded-full object-cover" onError={()=>setPhoto(undefined)}/>
  const id = avatarIndex(userId)
  const hair =
    id === 4 ? '#978988' : ['#373141', '#693d30', '#303743', '#54312b'][id % 4]
  const glasses = [2, 4, 7].includes(id)
  const long = [0, 1, 3, 6].includes(id)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      className="rounded-full"
    >
      <circle
        cx="32"
        cy="32"
        r="32"
        fill={colors[id] || (id === 11 ? '#c9eadf' : '#bcdfff')}
      />
      {id >= 10 ? (
        <text x="32" y="44" fontSize="35" textAnchor="middle">
          {id === 11 ? '⛺' : '🏡'}
        </text>
      ) : (
        <>
          <g fill={hair}>
            {[1, 4].includes(id) && <circle cx="39" cy="12" r="10" />}
            {id === 3 && (
              <>
                <circle cx="13" cy="30" r="10" />
                <circle cx="51" cy="30" r="10" />
              </>
            )}
            <rect
              x="11"
              y="9"
              width="42"
              height={long ? 49 : 34}
              rx={long ? 17 : 20}
            />
          </g>
          <path
            d="M8 68 Q10 48 32 48 T56 68"
            fill={
              [
                '#4877ba',
                '#f37c58',
                '#40788e',
                '#df5984',
                '#9978be',
                '#4885ac',
                '#ce714d',
                '#57826e',
                '#56587f',
              ][id]
            }
          />
          <g fill="#ffdab7">
            <circle cx="14" cy="35" r="5" />
            <circle cx="50" cy="35" r="5" />
            <rect x="14" y="15" width="36" height="36" rx="17" />
          </g>
          <path
            fill={hair}
            d={
              id === 3
                ? 'M12 30Q12 7 32 10Q53 10 52 30H38L35 23L34 30Z'
                : id % 2
                  ? 'M12 34Q8 9 32 10Q54 10 52 32Q40 28 35 19Q28 29 12 34'
                  : 'M12 32Q9 8 32 9Q54 9 52 33L44 21Q32 28 20 25Z'
            }
          />
          {[24, 40].map((x) => (
            <g key={x}>
              <ellipse cx={x} cy="35" rx="1.65" ry="2.5" fill="#352a2b" />
              <ellipse
                cx={x}
                cy="40"
                rx="4"
                ry="2"
                fill="#f99883"
                opacity=".6"
              />
              {glasses && (
                <circle
                  cx={x}
                  cy="35"
                  r="7"
                  stroke="#433641"
                  strokeWidth="1.6"
                  fill="none"
                />
              )}
            </g>
          ))}
          <path
            d="M29 42q3 4 6 0"
            fill="none"
            stroke="#9d4e42"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  )
}
