'use client';

// Autorización OAuth de la app de terreno (Asistente OpsRelay,
// Docs/carga-asistida/fas-integracion.md §9.3). Es la URL de autorización
// pública del proveedor OAuth de FAS: vive en fas-web porque la sesión de FAS
// (cookie de Better Auth) es de este dominio. Sin sesión, src/proxy.ts manda al
// login y vuelve aquí con la misma query.
//
// Con una sola empresa se autoriza sin preguntar (consentimiento implícito,
// servicio-asistente.md §9.1); con varias, el usuario elige con cuál entra: la
// app de terreno trabaja en esa empresa (`espacio` del token).

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { isHTTPError } from 'ky';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Spinner } from '@/components/ui/spinner';

type Preparacion = {
  cliente: { nombre: string };
  usuario: { nombre: string; email: string };
  empresas: { id: number; codigo: string; nombre: string }[];
  empresaPredeterminadaId: number | null;
};

const PARAMETROS = ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method'] as const;

function AutorizarOAuth() {
  const searchParams = useSearchParams();
  const [datos, setDatos] = useState<Preparacion | null>(null);
  const [empresaId, setEmpresaId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const autoEnviado = useRef(false);

  const solicitud = Object.fromEntries(PARAMETROS.map((p) => [p, searchParams.get(p) ?? '']));
  // Abierta a mano (sin la query que arma la app de terreno): no hay nada que autorizar.
  const sinSolicitud = !solicitud.client_id || !solicitud.redirect_uri;

  async function decidir(decision: 'APROBAR' | 'DENEGAR', empresa?: number) {
    setEnviando(true);
    setError(null);
    try {
      const r = await api
        .post('oauth/autorizar', { json: { ...solicitud, decision, ...(decision === 'APROBAR' ? { empresaId: empresa } : {}) } })
        .json<{ redirectTo: string }>();
      window.location.replace(r.redirectTo);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo completar la autorización.');
      setEnviando(false);
    }
  }

  useEffect(() => {
    if (sinSolicitud) return;
    let vigente = true;
    api
      .get('oauth/autorizar', { searchParams: solicitud })
      .json<Preparacion>()
      .then((d) => {
        if (!vigente) return;
        setDatos(d);
        const inicial = d.empresaPredeterminadaId ?? d.empresas[0]?.id;
        if (inicial != null) setEmpresaId(String(inicial));
        if (d.empresas.length === 1 && !autoEnviado.current) {
          autoEnviado.current = true;
          void decidir('APROBAR', d.empresas[0].id);
        }
      })
      .catch((e) => {
        if (!vigente) return;
        if (isHTTPError(e) && e.response.status === 401) {
          const from = window.location.pathname + window.location.search;
          window.location.replace(`/auth/sign-in?from=${encodeURIComponent(from)}`);
          return;
        }
        setError(e instanceof Error ? e.message : 'Solicitud de autorización inválida.');
      });
    return () => {
      vigente = false;
    };
    // La solicitud se lee una sola vez al abrir la página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unaEmpresa = datos?.empresas.length === 1;

  if (sinSolicitud) {
    return (
      <div className='bg-muted/30 flex min-h-screen items-center justify-center p-4'>
        <Card className='w-full max-w-md'>
          <CardHeader>
            <CardTitle>Autorización de la app de terreno</CardTitle>
            <CardDescription>Esta página se abre desde la app de terreno, no directamente.</CardDescription>
          </CardHeader>
          <CardContent className='text-muted-foreground space-y-2 text-sm'>
            <p>Abra la app de terreno y toque «Ingresar»: la app lo traerá aquí para que autorice el acceso a FAS.</p>
          </CardContent>
          <CardFooter className='flex justify-end'>
            <Button variant='outline' onClick={() => window.location.assign('/dashboard/overview')}>
              Ir a FAS
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className='bg-muted/30 flex min-h-screen items-center justify-center p-4'>
      <Card className='w-full max-w-md'>
        <CardHeader>
          <CardTitle>{datos ? `Ingresar a ${datos.cliente.nombre}` : 'Autorización'}</CardTitle>
          <CardDescription>
            {datos
              ? `${datos.cliente.nombre} usará su cuenta de FAS (${datos.usuario.email}) con sus mismos permisos.`
              : 'Verificando la solicitud…'}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          {error && <p className='text-destructive text-sm'>{error}</p>}
          {!datos && !error && (
            <div className='flex justify-center py-6'>
              <Spinner />
            </div>
          )}
          {datos && datos.empresas.length === 0 && (
            <p className='text-sm'>Su usuario no tiene empresas asignadas. Pida acceso al administrador.</p>
          )}
          {datos && unaEmpresa && !error && (
            <div className='text-muted-foreground flex items-center gap-2 text-sm'>
              <Spinner /> Ingresando con {datos.empresas[0].nombre}…
            </div>
          )}
          {datos && datos.empresas.length > 1 && (
            <div className='space-y-2'>
              <Label>¿Con qué empresa va a trabajar?</Label>
              <RadioGroup value={empresaId} onValueChange={setEmpresaId} disabled={enviando}>
                {datos.empresas.map((e) => (
                  <div key={e.id} className='flex items-center gap-2'>
                    <RadioGroupItem value={String(e.id)} id={`empresa-${e.id}`} />
                    <Label htmlFor={`empresa-${e.id}`} className='font-normal'>
                      {e.nombre}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
              <p className='text-muted-foreground text-xs'>Para cambiar de empresa después, vuelva a ingresar desde la app.</p>
            </div>
          )}
        </CardContent>
        {datos && !unaEmpresa && (
          <CardFooter className='flex justify-end gap-2'>
            <Button variant='outline' disabled={enviando} onClick={() => decidir('DENEGAR')}>
              Cancelar
            </Button>
            {datos.empresas.length > 0 && (
              <Button disabled={enviando || !empresaId} onClick={() => decidir('APROBAR', Number(empresaId))}>
                Continuar
              </Button>
            )}
          </CardFooter>
        )}
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AutorizarOAuth />
    </Suspense>
  );
}
