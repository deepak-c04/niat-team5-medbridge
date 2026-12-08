import test from 'node:test';
import assert from 'node:assert/strict';
import {extractPdfWithDocling} from '../src/docling.js';
test('PDF extraction fails clearly when Docling Serve is not configured',async()=>{await assert.rejects(extractPdfWithDocling(Buffer.from('%PDF-'),{baseUrl:''}),e=>e.status===503&&/DOCLING_URL/.test(e.message));});
