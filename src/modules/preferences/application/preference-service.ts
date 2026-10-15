import { ApplicationError } from '../../../shared/application-error.js';
import type {
  PreferenceFields,
  PreferenceRecord,
} from '../domain/preference.js';

export interface PreferenceRepository {
  find(userId: string, id: string): Promise<PreferenceRecord | null>;
  list(
    userId: string,
    limit: number,
    offset: number,
  ): Promise<PreferenceRecord[]>;
  categoryExists(userId: string, id: string): Promise<boolean>;
  create(userId: string, fields: PreferenceFields): Promise<PreferenceRecord>;
  replace(
    userId: string,
    id: string,
    fields: PreferenceFields,
  ): Promise<PreferenceRecord>;
  remove(userId: string, id: string): Promise<void>;
}

export class PreferenceService {
  constructor(private readonly repository: PreferenceRepository) {}
  list(userId: string, limit: number, offset: number) {
    return this.repository.list(userId, limit, offset);
  }
  async get(userId: string, id: string) {
    const preference = await this.repository.find(userId, id);
    if (!preference) throw new ApplicationError(404, 'PREFERENCE_NOT_FOUND');
    return preference;
  }
  async create(userId: string, fields: PreferenceFields) {
    await this.checkCategory(userId, fields.categoryId);
    return this.repository.create(userId, fields);
  }
  async replace(userId: string, id: string, fields: PreferenceFields) {
    await this.get(userId, id);
    await this.checkCategory(userId, fields.categoryId);
    return this.repository.replace(userId, id, fields);
  }
  remove(userId: string, id: string) {
    return this.repository.remove(userId, id);
  }
  private async checkCategory(userId: string, id: string | null) {
    if (id && !(await this.repository.categoryExists(userId, id)))
      throw new ApplicationError(422, 'INVALID_CATEGORY');
  }
}
