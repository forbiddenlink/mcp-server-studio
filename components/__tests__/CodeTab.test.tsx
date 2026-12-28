import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '@/lib/store/useStore'
import { PreviewPanel } from '../preview/PreviewPanel'

describe('empty preview', () => {
  beforeEach(() => {
    useStore.getState().tools.forEach((tool) => {
      useStore.getState().deleteTool(tool.id)
    })
  })

  it('opens on the code tab and can add a sample tool from there', () => {
    render(<PreviewPanel initialTab="code" />)
    expect(screen.getByText('No code yet')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Add a sample tool' }))

    expect(screen.queryByText('No code yet')).toBeNull()
    expect(useStore.getState().tools).toHaveLength(1)
  })

  it('opens on the structure tab by default', () => {
    render(<PreviewPanel />)
    expect(screen.getByText('No tools yet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add a sample tool' })).toBeTruthy()
  })
})
