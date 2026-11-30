import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import type { Environment } from '@/shared/model'

type EnvironmentContextValue = {
  environment: Environment
  setEnvironment: (environment: Environment) => void
}

const EnvironmentContext = createContext<EnvironmentContextValue | null>(null)

/**
 * Ambiente por defecto de los formularios (por ejemplo, una excepción nueva).
 * Ya no hay selector en la barra superior: solo existe dev, y el selector no
 * filtraba ninguna pantalla. Si vuelven QA y Prod, aquí vuelve el selector.
 */
export function EnvironmentProvider({
  children,
  initial = 'Dev',
}: {
  children: ReactNode
  initial?: Environment
}) {
  const [environment, setEnvironment] = useState<Environment>(initial)
  const value = useMemo(() => ({ environment, setEnvironment }), [environment])
  return <EnvironmentContext.Provider value={value}>{children}</EnvironmentContext.Provider>
}

export function useEnvironment(): EnvironmentContextValue {
  const context = useContext(EnvironmentContext)
  if (!context) throw new Error('useEnvironment must be used inside <EnvironmentProvider>')
  return context
}
