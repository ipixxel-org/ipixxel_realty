import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AddEmbedDomainDto, UpdateEmbedDomainDto } from './form-embed.dto';

const errorsOf = (cls: new () => object, body: object) =>
  validateSync(plainToInstance(cls, body) as object).map((e) => e.property);

describe('embed domain DTOs: the project name is required', () => {
  it('adding a website needs a project name', () => {
    expect(errorsOf(AddEmbedDomainDto, { domain: 'abc.com' })).toEqual(['projectName']);
    expect(errorsOf(AddEmbedDomainDto, { domain: 'abc.com', projectName: '   ' })).toEqual(['projectName']);
    expect(errorsOf(AddEmbedDomainDto, { domain: 'abc.com', projectName: 'Saritha Serena' })).toEqual([]);
  });

  it('trims the name', () => {
    const dto = plainToInstance(AddEmbedDomainDto, { domain: 'abc.com', projectName: '  Serena  ' });
    expect(dto.projectName).toBe('Serena');
  });

  it('the name can be changed later, but not cleared', () => {
    expect(errorsOf(UpdateEmbedDomainDto, { projectName: 'New name' })).toEqual([]);
    expect(errorsOf(UpdateEmbedDomainDto, { projectName: '' })).toEqual(['projectName']);
    expect(errorsOf(UpdateEmbedDomainDto, {})).toEqual(['projectName']);
  });
});
