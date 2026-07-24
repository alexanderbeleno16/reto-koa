export enum DocumentType {
  Cedula = 'cedula',
  Carne = 'carne',
  LicenciaConduccion = 'licencia-conduccion',
}

export const DOCUMENT_TYPE_LABELS: Readonly<Record<DocumentType, string>> = {
  [DocumentType.Cedula]: 'Cédula de ciudadanía',
  [DocumentType.Carne]: 'Carné de identificación',
  [DocumentType.LicenciaConduccion]: 'Licencia de conducción',
};
