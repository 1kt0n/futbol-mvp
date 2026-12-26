import { describe, expect, it } from 'vitest'
import { dateTimeLabel, parseApiDate, pickCurrentEvent, sortByStart, timeLabel } from './dates.js'

const ev = (id, date) => ({ id, starts_at: date.toISOString().replace('T', ' ').replace('Z', '+00:00') })

describe('fechas en pantalla', () => {
  it('usa siempre día/mes y 24 horas', () => {
    const d = new Date(2026, 11, 22, 22, 5)
    expect(dateTimeLabel(d)).toBe('mar 22/12, 22:05')
    expect(timeLabel(d)).toBe('22:05')
  })

  it('entiende el formato del backend y no rompe con vacíos', () => {
    expect(parseApiDate('2026-10-29 22:00:00+00:00').getTime()).toBe(Date.UTC(2026, 9, 29, 22))
    expect(dateTimeLabel(null)).toBe('')
    expect(dateTimeLabel('cualquiera')).toBe('')
  })
})

describe('evento con el que abre Gestión', () => {
  const now = new Date(2026, 11, 22, 21, 0)
  const viejo = ev('viejo', new Date(2026, 11, 10, 21, 0))
  const enJuego = ev('en-juego', new Date(2026, 11, 22, 20, 0))
  const hoy = ev('hoy', new Date(2026, 11, 22, 22, 0))
  const semana = ev('semana', new Date(2026, 11, 29, 22, 0))

  it('ordena del más cercano al más lejano', () => {
    expect(sortByStart([semana, hoy, enJuego]).map((e) => e.id)).toEqual(['en-juego', 'hoy', 'semana'])
  })

  it('elige el que se juega ahora o el próximo, no el viejo sin finalizar', () => {
    expect(pickCurrentEvent(sortByStart([semana, enJuego, viejo]), now).id).toBe('en-juego')
    expect(pickCurrentEvent(sortByStart([semana, hoy, viejo]), now).id).toBe('hoy')
    expect(pickCurrentEvent([viejo], now).id).toBe('viejo')
    expect(pickCurrentEvent([], now)).toBe(null)
  })
})
