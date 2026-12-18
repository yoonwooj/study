import { useEffect, useRef, useState } from 'react'
import { dayIndex, todayLabel } from '../lib/date.js'
import { fetchDailyWisdom } from '../lib/supabase.js'
import { shuffle } from '../lib/quiz.js'

const FAVORITES_KEY = 'kidsquiz:english-quote-favorites'
const FAVORITE_LIMIT = 20

function normalizeWord(value) {
  return String(value || '')
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .replace(/[^a-z'-]/g, '')
    .replace(/^['-]+|['-]+$/g, '')
}

function readFavorites() {
  try {
    const value = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

export default function DailyWisdomPage({ grade = 1 }) {
  const isYoung = Number(grade) <= 2
  const category = isYoung ? 'proverb' : 'quote'
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [day, setDay] = useState(() => dayIndex())
  const [speechRate, setSpeechRate] = useState(1)
  const [repeat, setRepeat] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [playingFavorite, setPlayingFavorite] = useState('')
  const [puzzleWords, setPuzzleWords] = useState([])
  const [selectedWords, setSelectedWords] = useState([])
  const [puzzleChecked, setPuzzleChecked] = useState(false)
  const [favorites, setFavorites] = useState(readFavorites)
  const [recording, setRecording] = useState(false)
  const [recordedUrl, setRecordedUrl] = useState('')
  const [recordingError, setRecordingError] = useState('')
  const repeatRef = useRef(false)
  const currentTextRef = useRef('')
  const audioRef = useRef(null)
  const speechRunRef = useRef(0)
  const [favoriteLimitOpen, setFavoriteLimitOpen] = useState(false)
  const recorderRef = useRef(null)
  const streamRef = useRef(null)
  const chunksRef = useRef([])

  useEffect(() => {
    const timer = window.setInterval(() => setDay(dayIndex()), 60 * 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchDailyWisdom(category, Number(grade))
      .then((rows) => { if (alive) setItems(rows) })
      .catch((e) => { if (alive) setError(e.message || '오늘의 콘텐츠를 불러오지 못했습니다.') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [category, grade])

  const item = items.length ? items[day % items.length] : null
  const quoteText = !isYoung && item?.content ? String(item.content).trim() : ''
  const quoteWords = quoteText.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*(?:[.,!?;:]*)/g) || []
  const quoteKey = quoteText
  const isFavorite = !!quoteText && favorites.some((entry) => entry.content === quoteText)

  useEffect(() => {
    repeatRef.current = repeat
  }, [repeat])

  useEffect(() => {
    currentTextRef.current = quoteText
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
    setSpeaking(false)
    setSelectedWords([])
    setPuzzleChecked(false)
    setPuzzleWords(shuffle(quoteWords.map((word, index) => ({ id: index, word }))))
    setRecordedUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return ''
    })
    setRecordingError('')
    return () => {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    }
  }, [quoteKey])

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speechRate
  }, [speechRate])

  useEffect(() => () => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
  }, [])

  useEffect(() => {
    try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites)) } catch { /* 저장 공간을 사용할 수 없는 경우에도 학습은 계속됩니다. */ }
  }, [favorites])

  useEffect(() => () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    if (recordedUrl) URL.revokeObjectURL(recordedUrl)
  }, [recordedUrl])

  const speakWithBrowser = (text, shouldRepeat = false) => {
    if (!text || !('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return
    const speechRun = ++speechRunRef.current
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    const voices = window.speechSynthesis.getVoices()
    const englishVoice = voices
      .filter((voice) => /^en(-|_)/i.test(voice.lang || ''))
      .sort((a, b) => {
        const score = (voice) => {
          const name = voice.name.toLowerCase()
          let value = 0
          if (/google us english/.test(name)) value += 100
          if (/microsoft.*(aria|jenny|guy|ana|ava|andrew)/.test(name)) value += 95
          if (/samantha|ava|allison|serena/.test(name)) value += 85
          if (/enhanced|premium|neural|natural/.test(name)) value += 30
          if (/en-us/i.test(voice.lang)) value += 20
          if (voice.localService) value += 2
          return value
        }
        return score(b) - score(a)
      })[0]
    if (englishVoice) utterance.voice = englishVoice
    utterance.lang = englishVoice?.lang || 'en-US'
    utterance.rate = speechRate
    utterance.pitch = 1.02
    utterance.volume = 1
    utterance.onstart = () => {
      if (speechRunRef.current === speechRun) setSpeaking(true)
    }
    utterance.onend = () => {
      if (speechRunRef.current !== speechRun) return
      if (shouldRepeat && repeatRef.current && currentTextRef.current === text) speakWithBrowser(text, true)
      else {
        setSpeaking(false)
        setPlayingFavorite('')
      }
    }
    utterance.onerror = () => {
      if (speechRunRef.current !== speechRun) return
      setSpeaking(false)
      setPlayingFavorite('')
    }
    window.speechSynthesis.speak(utterance)
  }

  // 뉴럴 TTS MP3를 먼저 재생하고, 파일을 불러오지 못할 때만 브라우저 음성으로 대신 읽습니다.
  const playAudio = (url, { fallbackText = '', shouldRepeat = false } = {}) => {
    stopSpeaking()
    if (typeof Audio === 'undefined') {
      if (fallbackText) speakWithBrowser(fallbackText, shouldRepeat)
      return
    }
    const audio = new Audio(url)
    audio.preload = 'auto'
    audio.playbackRate = speechRate
    audioRef.current = audio
    audio.onplay = () => setSpeaking(true)
    audio.onended = () => {
      if (audioRef.current !== audio) return
      if (shouldRepeat && repeatRef.current) {
        audio.currentTime = 0
        audio.play().catch(() => {
          audioRef.current = null
          setSpeaking(false)
        })
      } else {
        setSpeaking(false)
        setPlayingFavorite('')
      }
    }
    audio.onerror = () => {
      if (audioRef.current === audio) audioRef.current = null
      setSpeaking(false)
      if (!fallbackText) setPlayingFavorite('')
      if (fallbackText) speakWithBrowser(fallbackText, shouldRepeat)
    }
    audio.play().catch((error) => {
      if (audioRef.current === audio) audioRef.current = null
      setSpeaking(false)
      if (!fallbackText) setPlayingFavorite('')
      if (fallbackText && error?.name !== 'AbortError') speakWithBrowser(fallbackText, shouldRepeat)
    })
  }

  const speakWord = (word) => {
    const normalized = normalizeWord(word)
    if (!normalized) return
    playAudio(`/audio/words/${encodeURIComponent(normalized)}.mp3`, { fallbackText: normalized })
  }
  const speakQuote = () => {
    if (!item?.id) return
    if (item.audio_url) playAudio(item.audio_url, { fallbackText: quoteText, shouldRepeat: true })
    else if (Number(item.id) <= 424) playAudio(`/audio/quotes/${item.id}.mp3`, { fallbackText: quoteText, shouldRepeat: true })
    else speakWithBrowser(quoteText, true)
  }
  const playQuoteByContent = (text) => {
    const target = String(text || '').trim()
    if (!target) return
    const match = items.find((entry) => String(entry.content || '').trim() === target)
    // 신규 명언(425번 이후)은 저장소에 MP3 파일이 없으므로 404를 기다리지 않고 브라우저 음성으로 바로 읽습니다.
    if (match?.audio_url) {
      playAudio(match.audio_url, { fallbackText: target })
      setPlayingFavorite(target)
    } else if (match?.id && Number(match.id) <= 424) {
      playAudio(`/audio/quotes/${match.id}.mp3`, { fallbackText: target })
      setPlayingFavorite(target)
    } else {
      setPlayingFavorite(target)
      speakWithBrowser(target)
    }
  }
  const stopSpeaking = () => {
    speechRunRef.current += 1
    const audio = audioRef.current
    audioRef.current = null
    if (audio) {
      audio.onended = null
      audio.onerror = null
      audio.pause()
      audio.currentTime = 0
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    setSpeaking(false)
    setPlayingFavorite('')
  }

  const deleteFavorite = (content) => {
    if (playingFavorite === content) stopSpeaking()
    setFavorites((previous) => previous.filter((entry) => entry.content !== content))
  }

  const toggleFavorite = () => {
    if (!item || !quoteText) return
    if (isFavorite) {
      deleteFavorite(quoteText)
      return
    }
    if (favorites.length >= FAVORITE_LIMIT) {
      setFavoriteLimitOpen(true)
      return
    }
    setFavorites((previous) => [{ content: quoteText, meaning: item.meaning || '', author: item.attribution || item.title || '', savedAt: new Date().toISOString() }, ...previous])
  }

  const addPuzzleWord = (word) => {
    if (selectedWords.some((entry) => entry.id === word.id)) return
    setSelectedWords((previous) => [...previous, word])
    setPuzzleChecked(false)
  }
  const removePuzzleWord = (word) => {
    setSelectedWords((previous) => previous.filter((entry) => entry.id !== word.id))
    setPuzzleChecked(false)
  }
  const puzzleComplete = selectedWords.length === puzzleWords.length
    && selectedWords.map((entry) => entry.word).join(' ') === quoteWords.join(' ')

  const recordingSupported = typeof navigator !== 'undefined'
    && !!navigator.mediaDevices?.getUserMedia
    && typeof window !== 'undefined'
    && typeof window.MediaRecorder !== 'undefined'

  const startRecording = async () => {
    setRecordingError('')
    if (!recordingSupported) {
      setRecordingError('이 브라우저에서는 음성 녹음을 지원하지 않습니다. 최신 Chrome 또는 Safari를 이용해 주세요.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      chunksRef.current = []
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']
        .find((type) => MediaRecorder.isTypeSupported?.(type))
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      recorderRef.current = recorder
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        const nextUrl = URL.createObjectURL(blob)
        setRecordedUrl((previous) => {
          if (previous) URL.revokeObjectURL(previous)
          return nextUrl
        })
        stream.getTracks().forEach((track) => track.stop())
        streamRef.current = null
        setRecording(false)
      }
      recorder.start()
      setRecording(true)
    } catch (e) {
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      setRecordingError(e.name === 'NotAllowedError'
        ? '마이크 사용을 허용해 주세요. 브라우저 주소창의 사이트 권한에서 마이크를 켤 수 있어요.'
        : '마이크를 시작하지 못했습니다. 기기의 마이크 권한을 확인해 주세요.')
    }
  }

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
  }

  const speechSupported = typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && 'SpeechSynthesisUtterance' in window

  return (
    <main className="page daily-wisdom-page">
      <section className={`hero daily-wisdom-hero ${isYoung ? 'proverb-hero' : 'english-quote-hero'}`}>
        <small>{todayLabel()}</small>
        <b>{isYoung ? '💬 오늘의 하루속담' : '🌍 오늘의 영어명언'}</b>
        <p>매일 하나씩, 하루에 한 가지 좋은 생각을 만나요.</p>
      </section>
      {loading ? (
        <section className="card daily-wisdom-loading">오늘의 내용을 준비하고 있어요…</section>
      ) : error ? (
        <section className="card daily-wisdom-error" role="alert">{error}</section>
      ) : !item ? (
        <section className="card daily-wisdom-error">등록된 콘텐츠가 없습니다.</section>
      ) : (
        <>
          <section className="card daily-wisdom-card">
            {isYoung && <span className="daily-wisdom-day">DAY {String((day % 100) + 1).padStart(2, '0')} · 100일 콘텐츠</span>}
            {isYoung ? (
              <>
                <h2 className="daily-wisdom-title">{item.title}</h2>
                <p className="daily-wisdom-meaning">{item.meaning}</p>
                <p className="daily-wisdom-example">💡 예시: {item.content}</p>
              </>
            ) : (
              <>
                <div className="daily-wisdom-favorite-row">
                  <span className="daily-wisdom-day">TODAY'S QUOTE</span>
                  <button type="button" className={`quote-favorite ${isFavorite ? 'active' : ''}`} onClick={toggleFavorite} aria-pressed={isFavorite} aria-label={isFavorite ? '저장한 명언에서 삭제' : '오늘의 명언 저장'}>
                    {isFavorite ? '★ 저장됨' : '☆ 명언 저장'}
                  </button>
                </div>
                <p className="daily-wisdom-original" aria-label="단어를 선택해 발음을 들어보세요">
                  “{String(item.content).split(/(\s+)/).map((part, index) => {
                    if (!part.trim()) return part
                    const word = part.replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, '')
                    if (!word) return part
                    return <button key={`${word}-${index}`} type="button" className="quote-word" onClick={() => speakWord(word)} title={`${word} 발음 듣기`}>{part}</button>
                  })}”
                </p>
                <p className="daily-wisdom-meaning">{item.meaning}</p>
                <p className="daily-wisdom-author">— {item.attribution || item.title}</p>
                <div className="quote-audio" aria-label="영어 명언 듣기 기능">
                  <div className="quote-audio-actions">
                    <button type="button" className="quote-audio-play" onClick={speakQuote} disabled={!quoteText}><span aria-hidden="true">▶</span> {speaking ? '다시 듣기' : '영어 듣기'}</button>
                    <button type="button" className="quote-audio-stop" onClick={stopSpeaking}>정지</button>
                    <button type="button" className={`quote-audio-repeat ${repeat ? 'active' : ''}`} onClick={() => setRepeat((value) => !value)} aria-pressed={repeat}>↻ 반복 {repeat ? '켜짐' : '꺼짐'}</button>
                  </div>
                  <label className="quote-audio-rate">
                    <span>재생 속도</span>
                    <select value={speechRate} onChange={(event) => setSpeechRate(Number(event.target.value))}>
                      <option value="0.75">느리게 · 0.75배</option>
                      <option value="1">보통 · 1배</option>
                      <option value="1.25">빠르게 · 1.25배</option>
                    </select>
                  </label>
                  <div className="quote-recording">
                    <p className="quote-recording-title">🎙️ 내 목소리로 따라 말하기</p>
                    <p className="quote-audio-help">명언을 소리 내어 읽고 녹음한 뒤, 원어민 음성과 번갈아 들어보세요.</p>
                    <div className="quote-audio-actions">
                      {!recording
                        ? <button type="button" onClick={startRecording} disabled={!recordingSupported}>● 따라 말하기 · 녹음</button>
                        : <button type="button" className="quote-record-stop" onClick={stopRecording}>■ 녹음 끝내기</button>}
                      {recordedUrl && <button type="button" onClick={() => speakQuote()}>▶ 원어민 음성 듣기</button>}
                    </div>
                    {recordedUrl && <div className="quote-recorded"><span>내 목소리 녹음</span><audio controls src={recordedUrl}>녹음 재생을 지원하지 않는 브라우저입니다.</audio></div>}
                    {recording && <p className="quote-recording-live" role="status">녹음 중이에요. 다 읽었으면 녹음 끝내기를 눌러주세요.</p>}
                    {recordingError && <p className="quote-recording-error" role="alert">{recordingError}</p>}
                    <p className="quote-audio-help">녹음은 이 기기에서만 재생되며 서버로 전송되지 않습니다. 마이크 권한이 필요합니다.</p>
                  </div>
                  {!speechSupported && <p className="quote-audio-help">이 브라우저에서는 음성 재생을 지원하지 않습니다.</p>}
                  {speechSupported && <p className="quote-audio-help">AI가 생성한 미국식 영어 음성으로 읽어 줍니다. 저장된 음성 파일이 없거나 재생에 실패하면 브라우저 음성으로 대신 읽어 줍니다.</p>}
                </div>
              </>
            )}
          </section>
          {!isYoung && (
            <>
              <section className="card quote-puzzle">
                <div className="quote-section-heading">
                  <div><span>MINI GAME</span><h2>🧩 단어 퍼즐로 문장 완성하기</h2></div>
                  <button type="button" className="quote-puzzle-reset" onClick={() => { setSelectedWords([]); setPuzzleChecked(false) }}>다시 하기</button>
                </div>
                <p className="sub">아래 단어 카드를 순서대로 톡톡 눌러 오늘의 명언을 완성해 보세요.</p>
                <div className={`quote-puzzle-answer ${puzzleChecked ? (puzzleComplete ? 'correct' : 'incorrect') : ''}`} aria-live="polite">
                  {selectedWords.length
                    ? selectedWords.map((word) => <button type="button" key={word.id} onClick={() => removePuzzleWord(word)} title="눌러서 선택 취소">{word.word}</button>)
                    : <span>여기에 단어를 순서대로 놓아주세요.</span>}
                </div>
                <div className="quote-puzzle-words">
                  {puzzleWords.map((word) => {
                    const used = selectedWords.some((entry) => entry.id === word.id)
                    return <button type="button" key={word.id} disabled={used} onClick={() => addPuzzleWord(word)}>{word.word}</button>
                  })}
                </div>
                <button type="button" className="btn block quote-puzzle-check" disabled={selectedWords.length !== puzzleWords.length} onClick={() => setPuzzleChecked(true)}>문장 확인하기</button>
                {puzzleChecked && <p className={`quote-puzzle-feedback ${puzzleComplete ? 'correct' : 'incorrect'}`}>{puzzleComplete ? '🎉 정답이에요! 문장을 멋지게 완성했어요.' : '다시 순서를 생각해 보세요. 선택한 단어를 눌러 자리를 바꿀 수 있어요.'}</p>}
              </section>
              <section className="card quote-favorites">
                <div className="quote-section-heading"><div><span>MY COLLECTION</span><h2>⭐ 저장한 명언</h2></div><small>{favorites.length} / {FAVORITE_LIMIT}개</small></div>
                {favorites.length ? (
                  <div className="quote-favorites-list">
                    {favorites.map((entry) => (
                      <article className="quote-favorite-item" key={entry.content}>
                        <button type="button" className="quote-favorite-delete" aria-label={`저장한 명언 삭제: ${entry.content}`} title="저장한 명언 삭제" onClick={() => deleteFavorite(entry.content)}>
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path d="M6 3.75h12a1.25 1.25 0 0 1 1.25 1.25v15l-7.25-4.5-7.25 4.5V5A1.25 1.25 0 0 1 6 3.75Z" />
                            <path d="m9.25 8.5 5.5 5.5m0-5.5-5.5 5.5" />
                          </svg>
                        </button>
                        <p>{entry.content}</p>
                        <small>— {entry.author}</small>
                        <div>
                          <button type="button" className={playingFavorite === entry.content ? 'active' : ''} aria-pressed={playingFavorite === entry.content} onClick={() => playingFavorite === entry.content ? stopSpeaking() : playQuoteByContent(entry.content)}> {playingFavorite === entry.content ? '■ 재생 중 · 정지' : '▶ 다시 듣기'}</button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : <p className="sub">마음에 드는 명언의 별표를 눌러 저장해 보세요.</p>}
              </section>
            </>
          )}
        </>
      )}
      {favoriteLimitOpen && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="favoriteLimitTitle" onClick={() => setFavoriteLimitOpen(false)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h2 id="favoriteLimitTitle">⭐ 저장한 명언</h2>
            <p>최대 저장은 20개까지 가능합니다.</p>
            <p className="sub">저장한 명언을 하나 삭제한 뒤 다시 저장해 주세요.</p>
            <div className="modal-btns">
              <button type="button" className="btn" onClick={() => setFavoriteLimitOpen(false)}>확인</button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
