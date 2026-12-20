"""Algerian medication nomenclature.

Static list representing Algerian market medications.
Used by Exchange feature for medication selection.

Codes are synthetic but stable (DZ-XXXX). DCI, form, dosage are representative.
The list is intentionally small (60 entries) for demo — extend as needed.

This module is pure data + helpers, no DB/IO, mirror of app/core/algeria.py pattern.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Medication:
    code: str
    name: str
    dci: str
    form: str
    dosage: str


MEDICATIONS: tuple[Medication, ...] = (
    Medication("DZ-0001", "Doliprane 1000mg", "Paracetamol", "Comprimé", "1000mg"),
    Medication("DZ-0002", "Doliprane 500mg", "Paracetamol", "Comprimé", "500mg"),
    Medication("DZ-0003", "Efferalgan 500mg", "Paracetamol", "Comprimé effervescent", "500mg"),
    Medication("DZ-0004", "Augmentin 1g", "Amoxicilline + Acide clavulanique", "Comprimé", "1g"),
    Medication("DZ-0005", "Amoxil 500mg", "Amoxicilline", "Gélule", "500mg"),
    Medication("DZ-0006", "Clamoxyl 500mg", "Amoxicilline", "Gélule", "500mg"),
    Medication("DZ-0007", "Flagyl 500mg", "Métronidazole", "Comprimé", "500mg"),
    Medication("DZ-0008", "Spasfon 80mg", "Phloroglucinol", "Comprimé", "80mg"),
    Medication("DZ-0009", "Voltarène 50mg", "Diclofénac", "Comprimé", "50mg"),
    Medication("DZ-0010", "Profenid 100mg", "Kétoprofène", "Comprimé", "100mg"),
    Medication("DZ-0011", "Ventoline 100µg", "Salbutamol", "Aérosol", "100µg/dose"),
    Medication("DZ-0012", "Seretide 250/25", "Fluticasone + Salmétérol", "Aérosol", "250/25µg"),
    Medication("DZ-0013", "Plavix 75mg", "Clopidogrel", "Comprimé", "75mg"),
    Medication("DZ-0014", "Kardegic 75mg", "Acétylsalicylate de lysine", "Sachet", "75mg"),
    Medication("DZ-0015", "Lovenox 4000 UI", "Enoxaparine", "Solution injectable", "4000 UI"),
    Medication("DZ-0016", "Glucophage 500mg", "Metformine", "Comprimé", "500mg"),
    Medication("DZ-0017", "Glucophage 850mg", "Metformine", "Comprimé", "850mg"),
    Medication("DZ-0018", "Novorapid FlexPen", "Insuline asparte", "Stylo injecteur", "100 UI/ml"),
    Medication("DZ-0019", "Lantus SoloStar", "Insuline glargine", "Stylo injecteur", "100 UI/ml"),
    Medication("DZ-0020", "Amlor 5mg", "Amlodipine", "Comprimé", "5mg"),
    Medication("DZ-0021", "Amlor 10mg", "Amlodipine", "Comprimé", "10mg"),
    Medication("DZ-0022", "Tahor 20mg", "Atorvastatine", "Comprimé", "20mg"),
    Medication("DZ-0023", "Tahor 40mg", "Atorvastatine", "Comprimé", "40mg"),
    Medication("DZ-0024", "Omeprazole 20mg", "Oméprazole", "Gélule", "20mg"),
    Medication("DZ-0025", "Mopral 20mg", "Oméprazole", "Gélule", "20mg"),
    Medication("DZ-0026", "Zantac 150mg", "Ranitidine", "Comprimé", "150mg"),
    Medication("DZ-0027", "Imodium 2mg", "Lopéramide", "Gélule", "2mg"),
    Medication("DZ-0028", "Smecta", "Diosmectite", "Sachet", "3g"),
    Medication("DZ-0029", "Xanax 0.5mg", "Alprazolam", "Comprimé", "0.5mg"),
    Medication("DZ-0030", "Lexomil 6mg", "Bromazépam", "Comprimé", "6mg"),
    Medication("DZ-0031", "Deroxat 20mg", "Paroxétine", "Comprimé", "20mg"),
    Medication("DZ-0032", "Levothyrox 50µg", "Lévothyroxine", "Comprimé", "50µg"),
    Medication("DZ-0033", "Levothyrox 100µg", "Lévothyroxine", "Comprimé", "100µg"),
    Medication("DZ-0034", "Synthol", "Médicament combiné", "Solution", "—"),
    Medication("DZ-0035", "Biafine", "Trolamine", "Crème", "—"),
    Medication("DZ-0036", "Fucidine 2%", "Acide fusidique", "Crème", "2%"),
    Medication("DZ-0037", "Augmentin sirop 500mg", "Amoxicilline + Acide clavulanique", "Sirop", "500mg/5ml"),
    Medication("DZ-0038", "Claforan 1g", "Céfotaxime", "Poudre injectable", "1g"),
    Medication("DZ-0039", "Rocephine 1g", "Ceftriaxone", "Poudre injectable", "1g"),
    Medication("DZ-0040", "Solupred 20mg", "Prednisolone", "Comprimé", "20mg"),
    Medication("DZ-0041", "Cortancyl 5mg", "Prednisone", "Comprimé", "5mg"),
    Medication("DZ-0042", "Ventoline sirop", "Salbutamol", "Sirop", "2mg/5ml"),
    Medication("DZ-0043", "Brufen 400mg", "Ibuprofène", "Comprimé", "400mg"),
    Medication("DZ-0044", "Nurofen 200mg", "Ibuprofène", "Comprimé", "200mg"),
    Medication("DZ-0045", "Zyrtec 10mg", "Cétirizine", "Comprimé", "10mg"),
    Medication("DZ-0046", "Polaramine 5mg", "Dexchlorphéniramine", "Comprimé", "5mg"),
    Medication("DZ-0047", "Daflon 500mg", "Diosmine + Hespéridine", "Comprimé", "500mg"),
    Medication("DZ-0048", "Tanganil 500mg", "Acétylleucine", "Comprimé", "500mg"),
    Medication("DZ-0049", "Maxidrol", "Dexaméthasone + Néomycine", "Collyre", "—"),
    Medication("DZ-0050", "Pivalone 1%", "Tixocortol", "Suspension nasale", "1%"),
    Medication("DZ-0051", "Forlax 10g", "Macrogol 4000", "Sachet", "10g"),
    Medication("DZ-0052", "Dulcolax 5mg", "Bisacodyl", "Comprimé", "5mg"),
    Medication("DZ-0053", "Motilium 10mg", "Domperidone", "Comprimé", "10mg"),
    Medication("DZ-0054", "Primperan 10mg", "Métoclopramide", "Comprimé", "10mg"),
    Medication("DZ-0055", "Meteospasmyl", "Alvérine + Siméticone", "Capsule", "—"),
    Medication("DZ-0056", "Debridat 100mg", "Trimébutine", "Comprimé", "100mg"),
    Medication("DZ-0057", "Lasilix 40mg", "Furosémide", "Comprimé", "40mg"),
    Medication("DZ-0058", "Esidrex 25mg", "Hydrochlorothiazide", "Comprimé", "25mg"),
    Medication("DZ-0059", "CoAprovel 150/12.5", "Irbesartan + HCTZ", "Comprimé", "150/12.5mg"),
    Medication("DZ-0060", "Coveram 5/5mg", "Périndopril + Amlodipine", "Comprimé", "5/5mg"),
)

_VALID_CODES: frozenset[str] = frozenset(m.code for m in MEDICATIONS)
_CODE_MAP: dict[str, Medication] = {m.code: m for m in MEDICATIONS}


def get_medication_by_code(code: str) -> Medication | None:
    return _CODE_MAP.get(code)


def is_valid_medication_code(code: str) -> bool:
    return code in _VALID_CODES


def search_medications(query: str, limit: int = 20) -> list[Medication]:
    """Case-insensitive substring search on name, dci, code."""
    if not query or not query.strip():
        return list(MEDICATIONS[:limit])
    q = query.strip().lower()
    results: list[Medication] = []
    for m in MEDICATIONS:
        if q in m.name.lower() or q in m.dci.lower() or q in m.code.lower():
            results.append(m)
            if len(results) >= limit:
                break
    return results
