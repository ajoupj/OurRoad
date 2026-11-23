import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fieldSurveyJsonSchema } from '../src/admin/field-surveys.ts';

const out = fileURLToPath(
  new URL('../../../data/field/templates/field_survey_v1.schema.json', import.meta.url),
);
writeFileSync(out, `${JSON.stringify(fieldSurveyJsonSchema(), null, 2)}\n`);
console.log('data/field/templates/field_survey_v1.schema.json 생성 완료');
