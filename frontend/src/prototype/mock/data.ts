export const people = [
  '林夏',
  '妈妈',
  '爸爸',
  '小满',
  '外婆',
  '陈晨',
  '小姨',
  '舅舅',
  '阿泽',
]
export type Message = {
  from: number
  text: string
  time: string
  quote?: string
  image?: string
  day?: string
}
export type Chat = {
  id: number
  name: string
  members: number[]
  messages: Message[]
  pin?: boolean
  mute?: boolean
  unread?: number
}
const msg = (from: number, text: string, time: string): Message => ({
  from,
  text,
  time,
})
export const chats: Chat[] = [
  {
    id: 10,
    name: '幸福一家人',
    members: [0, 1, 2, 3, 4],
    pin: true,
    messages: [
      { ...msg(2, '明天我去看看露营的地方', '20:48'), day: '昨天' },
      msg(1, '周六天气很好，咱们去湖边野餐吧 ☀️', '10:12'),
      msg(0, '好呀！还是上次那片草地吗？', '10:13'),
      { ...msg(2, '今天路过拍了一张，草都绿了 🌿', '10:15'), image: 'lake' },
      msg(3, '哇，好漂亮！我要带上飞盘 🥏', '10:16'),
      {
        ...msg(0, '那我来准备三明治和水果 🍓', '10:18'),
        quote: '妈妈｜周六天气很好，咱们去湖边野餐吧 ☀️',
      },
      msg(1, '好嘞，那我们周六早上九点出发～', '10:20'),
    ],
  },
  {
    id: 1,
    name: '妈妈',
    members: [0, 1],
    pin: true,
    messages: [
      msg(0, '妈，今天做了什么好吃的？', '09:32'),
      msg(1, '给你留了排骨汤，记得回来喝呀', '09:45'),
    ],
  },
  {
    id: 11,
    name: '周末出逃计划',
    members: [0, 5, 8],
    mute: true,
    unread: 3,
    messages: [
      msg(8, '下周爬山去？', '09:06'),
      msg(5, '可以呀', '09:08'),
      msg(5, '我找到一条新的徒步路线！', '09:12'),
    ],
  },
  ...[2, 3, 4, 5, 6, 7, 8].map((id, i) => ({
    id,
    name: people[id],
    members: [0, id],
    unread: i === 1 ? 2 : 0,
    messages: [
      ...(i === 1 ? [msg(3, '姐，在吗', '08:40')] : []),
      {
        ...msg(
          id,
          [
            '车子刚洗好，周六我来开',
            '晚上一起去吃火锅吗 🍲',
            '好，早点休息 ❤️',
            '照片发你啦，记得查收',
            '下周来家里吃饭呀',
            '收到，谢谢小夏',
            '那就下次见！',
          ][i],
          ['08:56', '08:42', '昨天', '昨天', '周一', '周日', '周六'][i],
        ),
        day:
          i > 1
            ? ['', '', '昨天', '昨天', '周一', '周日', '周六'][i]
            : undefined,
      },
    ],
  })),
]
