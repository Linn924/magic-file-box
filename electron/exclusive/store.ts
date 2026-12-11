import {existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync, statSync} from 'node:fs';
import path from 'node:path';
import type {ExclusiveLicense, ExclusiveState} from '@shared/exclusive';
import {EXCLUSIVE_KEY_LIMIT} from '@shared/exclusive';
import {verifyExclusiveKey} from './verify';

export interface LicenseEncryption {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export class ExclusiveStore {
  private initialized = false;
  private bootToken = '';
  private activeLicense: ExclusiveLicense | undefined;
  private savedToken = '';
  constructor(private readonly file: string, private readonly publicKey: string, private readonly encryption: LicenseEncryption) {}
  private ensureInitialized() {
    if (this.initialized) return;
    this.initialized = true;
    const loaded = this.read();
    this.savedToken = this.bootToken = loaded.token;
    this.activeLicense = loaded.license;
  }
  private read(): { token: string; license: ExclusiveLicense | undefined } {
    try {
      if(!this.encryption.isEncryptionAvailable() || !existsSync(this.file) || statSync(this.file).size > 32768) return { token: '', license: undefined };
      const token = this.encryption.decryptString(readFileSync(this.file));
      const license = verifyExclusiveKey(token, this.publicKey);
      return license ? { token, license } : { token: '', license: undefined };
    } catch {return { token: '', license: undefined };}
  }
  snapshot(): ExclusiveState {
    this.ensureInitialized();
    return {active: !!this.activeLicense, profile: this.activeLicense?.profile, subject: this.activeLicense?.subject,
      pendingRestart: this.savedToken !== this.bootToken, canActivate: this.encryption.isEncryptionAvailable()};
  }
  activate(input: unknown): ExclusiveState {
    this.ensureInitialized();
    if(!verifyExclusiveKey(input, this.publicKey)) throw Error('KEY 无效或与本软件不匹配。');
    if(!this.encryption.isEncryptionAvailable()) throw Error('本机安全存储不可用，无法保存专属设置。');
    const token = (input as string).trim();
    if(token.length > EXCLUSIVE_KEY_LIMIT) throw Error('KEY 无效。');
    const encrypted = this.encryption.encryptString(token);
    mkdirSync(path.dirname(this.file), {recursive: true});
    const temporary = this.file+'.tmp';
    try {writeFileSync(temporary, encrypted, {mode: 0o600});renameSync(temporary, this.file);}
    catch {try{unlinkSync(temporary);}catch{}throw Error('专属设置保存失败，请重试。');}
    this.savedToken = token;
    return this.snapshot();
  }
  clear(): ExclusiveState {
    this.ensureInitialized();
    try {if(existsSync(this.file)) unlinkSync(this.file);}catch {throw Error('专属设置清除失败，请重试。');}
    this.savedToken = '';
    return this.snapshot();
  }
}
