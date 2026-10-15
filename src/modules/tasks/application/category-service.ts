import { ApplicationError } from '../../../shared/application-error.js';
import { categoryNameKey, type CategoryRecord } from '../domain/category.js';

export interface CategoryRepository {
  list(
    userId: string,
    limit: number,
    offset: number,
  ): Promise<CategoryRecord[]>;
  find(userId: string, id: string): Promise<CategoryRecord | null>;
  create(
    userId: string,
    name: string,
    nameKey: string,
  ): Promise<CategoryRecord>;
  update(
    userId: string,
    id: string,
    name: string,
    nameKey: string,
  ): Promise<CategoryRecord>;
  remove(userId: string, id: string): Promise<void>;
}

export class CategoryService {
  constructor(private readonly repository: CategoryRepository) {}
  list(userId: string, limit: number, offset: number) {
    return this.repository.list(userId, limit, offset);
  }
  async get(userId: string, id: string) {
    const category = await this.repository.find(userId, id);
    if (!category) throw new ApplicationError(404, 'CATEGORY_NOT_FOUND');
    return category;
  }
  create(userId: string, name: string) {
    return this.repository.create(userId, name, categoryNameKey(name));
  }
  update(userId: string, id: string, name: string) {
    return this.repository.update(userId, id, name, categoryNameKey(name));
  }
  remove(userId: string, id: string) {
    return this.repository.remove(userId, id);
  }
}
