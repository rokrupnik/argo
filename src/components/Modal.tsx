import { useLayoutEffect, useRef, type ReactNode } from 'react'

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
}

/**
 * Drži okno v vidnem delu zaslona, nad tipkovnico. Tipkovnica zmanjša samo
 * visualViewport, ne pa elementov s position: fixed, zato razliko dodamo kot odmik.
 */
function useKeyboardInset() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const vv = window.visualViewport
    const el = ref.current
    if (!vv || !el) return
    let lastBottom = 0
    const update = () => {
      const zoomed = vv.scale > 1.01
      const top = zoomed ? 0 : Math.max(0, vv.offsetTop)
      const bottom = zoomed ? 0 : Math.max(0, el.clientHeight - vv.offsetTop - vv.height)
      el.style.setProperty('--vv-top', `${top}px`)
      el.style.setProperty('--vv-bottom', `${bottom}px`)
      el.classList.toggle('keyboard-open', bottom > 100)
      // ob odprtju tipkovnice naj polje, v katerega pišemo, ostane vidno
      if (bottom > lastBottom && el.contains(document.activeElement)) {
        document.activeElement?.scrollIntoView({ block: 'nearest' })
      }
      lastBottom = bottom
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  return ref
}

export default function Modal({ title, onClose, children }: ModalProps) {
  const backdropRef = useKeyboardInset()
  return (
    <div className="modal-backdrop" ref={backdropRef} onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Zapri">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
