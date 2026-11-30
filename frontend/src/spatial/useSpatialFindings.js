// ==========================================
// HOOK: hitung temuan sekali, dipakai di beberapa tempat
// (FindingsPanel di bawah peta)
// ==========================================

import { useMemo } from 'react'
import { generateFindings } from './findingsEngine.js'

export default function useSpatialFindings(
  {
    feature,
    geometryResult,
    accessibilityResult,
    landuseResult,
    facilityResult
  },
  thresholds
) {
  return useMemo(
    () =>
      generateFindings(
        {
          feature,
          geometryResult,
          accessibilityResult,
          landuseResult,
          facilityResult
        },
        thresholds
      ),
    [
      feature,
      geometryResult,
      accessibilityResult,
      landuseResult,
      facilityResult,
      thresholds
    ]
  )
}
