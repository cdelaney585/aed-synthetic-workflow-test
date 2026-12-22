import json
import re
import struct
import unittest
import zlib
from pathlib import Path

FIXTURES = Path(__file__).resolve().parent
FEATURES_FILE = FIXTURES / 'aed_features.json'
PHOTO_FILE = FIXTURES / 'synthetic_aed_test_photo.png'
DOCUMENT_FILE = FIXTURES / 'synthetic_aed_test_document.pdf'

EXPECTED_FIELDS = [
    ('OBJECTID', 'esriFieldTypeOID', None),
    ('FacilityID', 'esriFieldTypeString', 32),
    ('Name', 'esriFieldTypeString', 80),
    ('Status', 'esriFieldTypeString', 60),
    ('Notes', 'esriFieldTypeString', 255),
    ('SiteType', 'esriFieldTypeString', 80),
    ('RoadReference', 'esriFieldTypeString', 120),
    ('AccessNotes', 'esriFieldTypeString', 160),
    ('PhotoFile', 'esriFieldTypeString', 80),
    ('DocumentFile', 'esriFieldTypeString', 80),
]
EXPECTED = [
    {
        'geometry': {'x': -117.1820, 'y': 34.0554, 'spatialReference': {'wkid': 4326}},
        'attributes': {
            'OBJECTID': 1, 'FacilityID': 'AED-SYN-RED-001',
            'Name': 'Synthetic AED Test Point 001',
            'Status': 'SYNTHETIC TEST ONLY - NOT VERIFIED',
            'Notes': 'Synthetic test point near a public-road reference; not a real AED location. Synthetic test data; do not navigate to or rely on this record.',
            'SiteType': 'Synthetic AED point (test fixture only)',
            'RoadReference': 'E Redlands Blvd / N Orange St vicinity (synthetic approximation)',
            'AccessNotes': 'No access information; this is not a real site.',
            'PhotoFile': 'synthetic_aed_test_photo.png',
            'DocumentFile': 'synthetic_aed_test_document.pdf',
        },
    },
    {
        'geometry': {'x': -117.1787, 'y': 34.0620, 'spatialReference': {'wkid': 4326}},
        'attributes': {
            'OBJECTID': 2, 'FacilityID': 'AED-SYN-RED-002',
            'Name': 'Synthetic AED Test Point 002',
            'Status': 'SYNTHETIC TEST ONLY - NOT VERIFIED',
            'Notes': 'Synthetic test point near a public-road reference; not a real AED location. Synthetic test data; do not navigate to or rely on this record.',
            'SiteType': 'Synthetic AED point (test fixture only)',
            'RoadReference': 'E Citrus Ave / N University St vicinity (synthetic approximation)',
            'AccessNotes': 'No access information; this is not a real site.',
            'PhotoFile': 'synthetic_aed_test_photo.png',
            'DocumentFile': 'synthetic_aed_test_document.pdf',
        },
    },
    {
        'geometry': {'x': -117.1690, 'y': 34.0675, 'spatialReference': {'wkid': 4326}},
        'attributes': {
            'OBJECTID': 3, 'FacilityID': 'AED-SYN-RED-003',
            'Name': 'Synthetic AED Test Point 003',
            'Status': 'SYNTHETIC TEST ONLY - NOT VERIFIED',
            'Notes': 'Synthetic test point near a public-road reference; not a real AED location. Synthetic test data; do not navigate to or rely on this record.',
            'SiteType': 'Synthetic AED point (test fixture only)',
            'RoadReference': 'Lugonia Ave / Alabama St vicinity (synthetic approximation)',
            'AccessNotes': 'No access information; this is not a real site.',
            'PhotoFile': 'synthetic_aed_test_photo.png',
            'DocumentFile': 'synthetic_aed_test_document.pdf',
        },
    },
]

class AEDFixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(FEATURES_FILE.read_text(encoding='utf-8'))

    def test_feature_set_schema_and_exact_records(self):
        self.assertEqual(self.data['displayFieldName'], 'Name')
        self.assertEqual(self.data['geometryType'], 'esriGeometryPoint')
        self.assertEqual(self.data['spatialReference'], {'wkid': 4326})
        actual_fields = [(f['name'], f['type'], f.get('length')) for f in self.data['fields']]
        self.assertEqual(actual_fields, EXPECTED_FIELDS)
        self.assertEqual(self.data['features'], EXPECTED)

    def test_ids_synthetic_labels_and_redlands_area_coordinates(self):
        records = self.data['features']
        ids = [r['attributes']['FacilityID'] for r in records]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(ids, ['AED-SYN-RED-001', 'AED-SYN-RED-002', 'AED-SYN-RED-003'])
        for record in records:
            attrs = record['attributes']
            self.assertIn('SYNTHETIC', attrs['Status'])
            self.assertIn('Synthetic', attrs['Name'])
            self.assertIn('synthetic', attrs['Notes'].lower())
            self.assertIn('not a real aed', attrs['Notes'].lower())
            self.assertIn('synthetic approximation', attrs['RoadReference'].lower())
            self.assertEqual(set(attrs), {f[0] for f in EXPECTED_FIELDS})
            x, y = record['geometry']['x'], record['geometry']['y']
            self.assertTrue(-117.22 <= x <= -117.13)
            self.assertTrue(34.02 <= y <= 34.10)
            self.assertEqual(record['geometry']['spatialReference'], {'wkid': 4326})

    def test_photo_is_valid_small_png(self):
        data = PHOTO_FILE.read_bytes()
        self.assertTrue(data.startswith(b'\x89PNG\r\n\x1a\n'))
        pos, chunks, ihdr, image_data = 8, [], None, []
        while pos < len(data):
            length = struct.unpack('>I', data[pos:pos + 4])[0]
            kind = data[pos + 4:pos + 8]
            payload = data[pos + 8:pos + 8 + length]
            crc = struct.unpack('>I', data[pos + 8 + length:pos + 12 + length])[0]
            self.assertEqual(crc, zlib.crc32(kind + payload) & 0xffffffff)
            chunks.append(kind)
            if kind == b'IHDR':
                ihdr = struct.unpack('>2I5B', payload)
            if kind == b'IDAT':
                image_data.append(payload)
            pos += 12 + length
            if kind == b'IEND':
                break
        self.assertEqual(pos, len(data))
        self.assertEqual(chunks, [b'IHDR', b'IDAT', b'IEND'])
        self.assertEqual(ihdr[:2], (96, 64))
        self.assertEqual(len(zlib.decompress(b''.join(image_data))), 64 * (1 + 96 * 3))

    def test_document_is_well_formed_synthetic_pdf(self):
        data = DOCUMENT_FILE.read_bytes()
        self.assertTrue(data.startswith(b'%PDF-1.4'))
        self.assertTrue(data.rstrip().endswith(b'%%EOF'))
        self.assertIn(b'SYNTHETIC TEST ATTACHMENT', data)
        self.assertIn(b'NOT A REAL AED RECORD', data)
        match = re.search(rb'startxref\s+(\d+)', data)
        self.assertIsNotNone(match)
        self.assertEqual(data[int(match.group(1)):int(match.group(1)) + 4], b'xref')
        self.assertIn(b'/Type /Catalog', data)
        self.assertIn(b'/Type /Page', data)
        declared_length = int(re.search(rb'/Length (\d+)', data).group(1))
        stream_start = data.index(b'stream\n') + len(b'stream\n')
        stream_end = data.index(b'\nendstream', stream_start)
        self.assertEqual(declared_length, stream_end - stream_start)

if __name__ == '__main__':
    unittest.main()

