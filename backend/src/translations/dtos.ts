export class UpdateTranslationDto {
  key: string;
  lang: 'en' | 'am' | 'om' | 'so';
  value: string;
}

export class FindTranslationsDto {
  page?: number;
  pageSize?: number;
  lang?: 'en' | 'am' | 'om' | 'so';
  search?: string;
}