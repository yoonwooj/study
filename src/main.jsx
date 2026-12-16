import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './styles.css'

// 화면 확대·축소 차단
// iOS 10+ Safari는 viewport의 user-scalable=no를 무시하므로, 제스처 이벤트와
// 두 손가락 터치 이동을 직접 막아야 실제 아이폰에서도 확대가 되지 않는다.
const stopZoom = (e) => {
  if (e.cancelable) e.preventDefault()
}
if (typeof document !== 'undefined') {
  document.addEventListener('gesturestart', stopZoom, { passive: false })
  document.addEventListener('gesturechange', stopZoom, { passive: false })
  document.addEventListener('gestureend', stopZoom, { passive: false })
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches && e.touches.length > 1) stopZoom(e)
    },
    { passive: false }
  )
  // iOS가 dblclick 때 확대하지 않도록 (더블탭 확대)
  document.addEventListener(
    'dblclick',
    (e) => {
      stopZoom(e)
    },
    { passive: false }
  )
}

createRoot(document.getElementById('root')).render(
  <>
    <App />
  </>
)
