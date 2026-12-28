'use client'

import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useStore } from '@/lib/store/useStore'
import { createSampleTool } from './ManifestSheet'

export function AddSampleToolButton({ label = 'Add a sample tool' }: { label?: string }) {
  const { addTool } = useStore()

  return (
    <Button
      variant="outline"
      size="sm"
      className="mt-4"
      onClick={() => addTool(createSampleTool())}
    >
      <Plus className="w-4 h-4 mr-1" />
      {label}
    </Button>
  )
}
