import PageContainer from '@/components/layout/page-container'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SaldosMaterialesClient } from '@/features/reportes/saldos-materiales/components/saldos-materiales-client'
import { SaldosTercerosClient } from '@/features/reportes/saldos-materiales/components/saldos-terceros-client'

export const metadata = {
  title: 'FAS — Stock de Materiales',
}

export default function Page() {
  return (
    <PageContainer
      pageTitle='Stock de Materiales'
      pageDescription='Saldo actual por artículo y bodega, y material en poder de terceros.'
    >
      <Tabs defaultValue='bodegas' className='space-y-4'>
        <TabsList>
          <TabsTrigger value='bodegas'>Por bodega</TabsTrigger>
          <TabsTrigger value='terceros'>En poder de terceros</TabsTrigger>
        </TabsList>
        <TabsContent value='bodegas'>
          <SaldosMaterialesClient />
        </TabsContent>
        <TabsContent value='terceros'>
          <SaldosTercerosClient />
        </TabsContent>
      </Tabs>
    </PageContainer>
  )
}
