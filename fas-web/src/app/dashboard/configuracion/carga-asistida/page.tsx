import PageContainer from '@/components/layout/page-container'
import { AprendizajeClient } from '@/features/carga-asistida/components/aprendizaje-client'

export const metadata = {
  title: 'FAS — Carga Asistida',
}

export default function Page() {
  return (
    <PageContainer
      pageTitle='Carga Asistida'
      pageDescription='Formatos y alias aprendidos por DataNorm para esta empresa, y uso de IA.'
    >
      <AprendizajeClient />
    </PageContainer>
  )
}
