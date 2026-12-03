import PageContainer from '@/components/layout/page-container'
import { searchParamsCache } from '@/lib/searchparams'
import { SearchParams } from 'nuqs/server'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { IntegracionListingClient } from '@/features/integraciones/components/integracion-listing-client'
import { ClientesApiTab } from '@/features/integraciones/clientes-api/components/clientes-api-tab'

export const metadata = {
  title: 'FAS — Integraciones'
}

type PageProps = {
  searchParams: Promise<SearchParams>
}

export default async function Page(props: PageProps) {
  const searchParams = await props.searchParams
  searchParamsCache.parse(searchParams)

  return (
    <PageContainer
      pageTitle='Integraciones'
      pageDescription='Sistemas externos que FAS consume (ej. AGL360) y clientes de terceros que consumen la API de FAS.'
    >
      <Tabs defaultValue='salientes' className='flex flex-1 flex-col'>
        <TabsList>
          <TabsTrigger value='salientes'>Sistemas externos</TabsTrigger>
          <TabsTrigger value='clientes-api'>Clientes API (terceros)</TabsTrigger>
        </TabsList>
        <TabsContent value='salientes' className='flex flex-1 flex-col'>
          <IntegracionListingClient />
        </TabsContent>
        <TabsContent value='clientes-api'>
          <ClientesApiTab />
        </TabsContent>
      </Tabs>
    </PageContainer>
  )
}
