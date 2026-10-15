export interface CategoryRecord {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export function categoryNameKey(name: string): string {
  return name.trim().normalize('NFKC').toLocaleLowerCase('pt-BR');
}
