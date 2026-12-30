-- Alta de contactos nuevos (filas VERDES) desde Carga_Direcciones_Contactos.xlsx
-- Reglas: '0'/vacío -> NULL; espacios colapsados; nombre faltante -> 'Contacto';
-- filas totalmente vacías OMITIDAS. El código CON se autogenera continuando la
-- secuencia global por empresa (prefijo 'CON', 3 dígitos), igual que PrefijoCodigo.
--
-- IMPORTANTE (multi-empresa): la secuencia CON es por empresa; se calcula por
-- empresaId de cada entidad. Si una entidad existe en más de una empresa con el
-- mismo código, revisá el resultado antes de confirmar. Ejecutar en transacción.

BEGIN;

WITH nuevos(ord, ent_codigo, nombre, rut, whatsapp, email, telefono) AS (
  VALUES
  ( 43, 'EN0002', 'Contacto', NULL, NULL, 'aaaensaglobal@gmail.com', '+917218722845'),
  ( 44, 'EN0003', 'Contacto', NULL, NULL, 'agironj@agroiberica.com.gt', '502 3147 7121'),
  ( 45, 'EN0004', 'Contacto', NULL, NULL, NULL, '00966505783340 - Fax: 0096626287575'),
  ( 46, 'EN0006', 'Mansour Nana', NULL, NULL, 'mnana@albakrawe.sa', '+966 50 266 7987'),
  ( 48, 'EN0008', 'ABDULHALIM JAMAL', NULL, NULL, 'abdulhalim.o.jamal@gmail.com/ abdulhalim@alwaysfresh.ae', '+971 45774724'),
  ( 51, 'EN0011', 'Contacto', NULL, NULL, 'baraskarandsons2026@gmail.com', NULL),
  ( 53, 'EN0013', 'Contacto', NULL, NULL, NULL, '4936441484'),
  ( 55, 'EN0015', 'Contacto', NULL, NULL, NULL, '(514) 382-3232 - Fax: (514) 382-0619'),
  ( 58, 'EN0018', 'Contacto', NULL, NULL, 'Surtidora.jyr@hotmail.com', NULL),
  ( 59, 'EN0019', 'Contacto', NULL, NULL, NULL, '502 6620-8800'),
  ( 60, 'EN0020', 'Contacto', NULL, NULL, 'hasilbumiagro@gmail.com', '081278746739'),
  ( 61, 'EN0021', 'Contacto', NULL, NULL, 'delilestarijaya88@yahoo.com', '089694331671'),
  ( 62, 'EN0022', 'Contacto', NULL, NULL, 'cvsinarpagiperkasa@gmail.com', '+62 815-5331-1199'),
  ( 63, 'EN0023', 'Contacto', NULL, NULL, 'ecops@oppy.com; invoppy@oppy.com', '302-533-0779'),
  ( 64, 'EN0024', 'Contacto', NULL, NULL, 'importaciones@diprom.net', '2553-1882'),
  ( 65, 'EN0025', 'Contacto', NULL, NULL, 'contact@excellencefruits.com', '+596 696 09 13 06'),
  ( 66, 'EN0026', 'Contacto', NULL, NULL, NULL, '+562 22443222'),
  ( 67, 'EN0027', 'Andres Pacheco', NULL, NULL, 'apacheco@frutam.cl', NULL),
  ( 68, 'EN0029', 'ELISA PEREZ DE BONILLA', NULL, NULL, 'elisa@freshfruits-sv.com', '503 7015 8999'),
  ( 70, 'EN0031', 'DIANA LASCANO', NULL, NULL, 'comercioexterior@fresto-foods.com', '+ 593 982512839'),
  ( 73, 'EN0034', 'Contacto', NULL, NULL, 'gerente@fru-mix.com / comercioexterior@fru-mix.com', '+584248689623'),
  ( 77, 'EN0038', 'Contacto', NULL, NULL, NULL, '1136438650'),
  ( 80, 'EN0042', 'Contacto', NULL, NULL, NULL, '27219449700'),
  ( 81, 'EN0043', 'Contacto', NULL, NULL, 'cusimp@gls.com.kh', '+855 11 335 775'),
  ( 82, 'EN0045', 'OSCAR REYES', NULL, NULL, NULL, '50254147753'),
  ( 83, 'EN0046', 'Contacto', NULL, NULL, 'Atuldumra@gmail.com', NULL),
  ( 85, 'EN0048', 'Contacto', NULL, NULL, 'comercioexterior@naturafoods.com.co', '3178122595'),
  ( 86, 'EN0050', 'MIGDALIA GONZALEZ', NULL, NULL, 'mgonzalez@sarcofruitsa.com.ec>', '+59343903285'),
  ( 91, 'EN0057', 'Sam Iwamoto', NULL, NULL, 'jpa@linkline.com', '+1 (310) 503-5876'),
  ( 95, 'EN0061', 'Contacto', NULL, NULL, 'Isa@legacytradingusa.com', '206 484-2864'),
  ( 97, 'EN0065', 'Mrs Thanh Huyen', NULL, NULL, 'dhthuyen@giahungcorp.vn; DOCSLOCQUA@Locqua.vn', '+(84)- 903542088'),
  ( 98, 'EN0066', 'Contacto', NULL, NULL, 'import.mahira@gmail.com', '+919920202296'),
  (102, 'EN0070', 'WILLY VEREPLA', NULL, NULL, 'wverepla@midicaraibes.com', '+590 590 326 588 / +590 690 821 688'),
  (103, 'EN0071', 'Philippe KESTELOOT', NULL, NULL, 'pkesteloot@midicaraibes.com', '0594 25 12 84'),
  (104, 'EN0072', 'Jean Marc LIMERY', NULL, NULL, 'jmlimery@midicaraibes.com', '+596 596 77 10 33'),
  (105, 'EN0075', 'IGNACIO PINTO', NULL, NULL, 'ignacio@nwft.cl', '(56-2)29493365'),
  (107, 'EN0077', 'Claudio Olave', NULL, NULL, 'docs@pacifictrellisfruit.com', '559-255-5437'),
  (110, 'EN0081', 'Contacto', NULL, NULL, 'hasilalampermai@gmail.com', NULL),
  (111, 'EN0082', 'Contacto', NULL, NULL, 'indopar.p@gmail.com', '081314208197'),
  (112, 'EN0083', 'STANLEY', NULL, NULL, 'primatama.mb@gmail.com', '08118952603'),
  (113, 'EN0084', 'Contacto', NULL, NULL, 'saktiabadikilat@gmail.com', '082122686881'),
  (114, 'EN0085', 'SAGI', NULL, NULL, 'pt.sentosakaryaputro@gmail.com', '+62 812-7874-6739'),
  (115, 'EN0086', 'Contacto', NULL, NULL, 'sourabh@rbfruitech.in', NULL),
  (117, 'EN0089', 'Contacto', NULL, NULL, 'marproco@gmail.com', NULL),
  (119, 'EN0091', 'Contacto', NULL, NULL, 'documents@salixfruits.com', '(770) 884-4454'),
  (120, 'EN0092', 'Lena Sibou', NULL, NULL, 'l.sibou@seafrigo.com', '+ 590 590 250 493'),
  (121, 'EN0093', 'Anna Mota', NULL, NULL, 'amota@seaprosas.com', NULL),
  (122, 'EN0094', 'Contacto', NULL, NULL, NULL, '(593) 962798861'),
  (123, 'EN0095', 'Contacto', NULL, NULL, 'fperalta@exser.cl', NULL),
  (124, 'EN0097', 'Contacto', NULL, NULL, NULL, '+33596755536'),
  (131, 'EN0105', 'Contacto', NULL, NULL, NULL, '+81 3 6870 3001 - Mobile : +81 90 6100 5145 - FAX : +81 3 6870 3101'),
  (132, 'EN0107', 'Aileen Tejero', NULL, NULL, 'gimwc@grapeking.com', '00 1 661 395 7100'),
  (134, 'EN0109', 'Alberto Lopez Oroz', NULL, NULL, 'albertolopez@grupotarahumara.com.mx', '52-33-30014500'),
  (135, 'EN0110', 'Contacto', NULL, NULL, NULL, '503 2278-0652'),
  (137, 'EN0112', 'Contacto', NULL, NULL, NULL, 'PHONE: +1.805.549.0871 FAX: +1.805.549.0874'),
  (140, 'EN0115', 'PATRICIO ULLOA', NULL, NULL, 'patricio@8fuegos.com', '(56-2) 2395 2000'),
  (142, 'EN0117', 'Contacto', NULL, NULL, 'ngktrdg@gmail.com', NULL),
  (146, 'EN0121', 'Contacto', NULL, NULL, 'ngktrdg@gmail.com', NULL),
  (148, 'EN0123', 'Adriana Salazar', NULL, NULL, 'adrianasm0611@gmail.com', '+57 317 2996179'),
  (149, 'EN0124', 'Contacto', NULL, NULL, 'sangthongsuk2@gmail.com>', NULL),
  (150, 'EN0125', 'Contacto', NULL, NULL, NULL, '203-683-0348'),
  (153, 'EN0128', 'Contacto', NULL, NULL, 'transportes@luisvicente.com', NULL),
  (155, 'EN0130', 'Contacto', NULL, NULL, NULL, '925-299-9939'),
  (156, 'EN0131', 'Contacto', NULL, NULL, 'fruandina@fruandina.com', NULL),
  (157, 'EN0132', 'Contacto', NULL, NULL, 'arrivals@duerbeck.com', NULL),
  (160, 'EN0135', 'Cao ShiTao/ Liu LingLing', NULL, NULL, 'caoshitao@smhn.com.cn/ liulingling@smhn.com.cn', '+86 18142290690 /+86 15801596324')
),
resueltos AS (
  SELECT n.ord, n.nombre, n.rut, n.whatsapp, n.email, n.telefono,
         e.id AS entidad_id, e."empresaId" AS empresa_id
  FROM nuevos n
  JOIN entidades e ON e.codigo = n.ent_codigo AND e."eliminadoEn" IS NULL
),
base AS (
  SELECT r.empresa_id,
         COALESCE(MAX(CAST(SUBSTRING(c.codigo FROM 4) AS INTEGER)), 0) AS max_num
  FROM (SELECT DISTINCT empresa_id FROM resueltos) r
  LEFT JOIN entidad_contactos c
    ON c."entidadId" IN (SELECT id FROM entidades WHERE "empresaId" = r.empresa_id)
   AND c.codigo ~ '^CON[0-9]+$'
  GROUP BY r.empresa_id
),
asignados AS (
  SELECT r.*,
         b.max_num + ROW_NUMBER() OVER (PARTITION BY r.empresa_id ORDER BY r.ord) AS seq
  FROM resueltos r JOIN base b ON b.empresa_id = r.empresa_id
)
INSERT INTO entidad_contactos
  ("entidadId", codigo, nombre, rut, whatsapp, email, telefono, "esRepresentanteLegal", "creadoEn", "creadoPor")
SELECT entidad_id, 'CON' || LPAD(seq::text, 3, '0'),
       nombre, rut, whatsapp, email, telefono,
       false, NOW(), 'carga-contactos'
FROM asignados
ORDER BY ord;

-- Verificación antes de confirmar:
--   SELECT count(*) FROM entidad_contactos WHERE "creadoPor" = 'carga-contactos';
COMMIT;
