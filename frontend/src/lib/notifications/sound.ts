let context: AudioContext | null = null

export async function prepareMessageSound() {
  try {
    context ??= new AudioContext()

    if (context.state === 'suspended') {
      await context.resume()
    }
  } catch {
    // 浏览器可能尚未允许音频播放
  }
}

export function playMessageSound() {
  if (!context || context.state !== 'running') return

  const now = context.currentTime

  const notes = [
    { frequency: 660, offset: 0 },
    { frequency: 880, offset: 0.09 },
  ]

  for (const note of notes) {
    const oscillator = context.createOscillator()
    const gain = context.createGain()

    const start = now + note.offset
    const end = start + 0.16

    oscillator.type = 'sine'
    oscillator.frequency.value = note.frequency

    gain.gain.setValueAtTime(0.001, start)
    gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.001, end)

    oscillator.connect(gain)
    gain.connect(context.destination)

    oscillator.start(start)
    oscillator.stop(end)

    oscillator.onended = () => {
      oscillator.disconnect()
      gain.disconnect()
    }
  }
}
