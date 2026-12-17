use serde::{Deserialize, Serialize};

/// A box on a PDF page as fractions of the page size, origin at the top-left.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct NormalizedRectRecord {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl NormalizedRectRecord {
    pub fn is_on_page(&self) -> bool {
        const TOLERANCE: f64 = 1e-6;
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite() && *value >= 0.0)
            && self.x + self.width <= 1.0 + TOLERANCE
            && self.y + self.height <= 1.0 + TOLERANCE
    }
}

/// Where a source segment lies on its page: one box per line, in reading order.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceLocatorRecord {
    pub page: u32,
    pub rects: Vec<NormalizedRectRecord>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSegmentRecord {
    pub segment_id: String,
    pub page: u32,
    pub block_type: String,
    pub text: String,
    pub extraction_method: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_locator: Option<SourceLocatorRecord>,
}

impl SourceSegmentRecord {
    /// A locator is kept only when it describes boxes on the segment's own page.
    pub fn has_valid_locator(&self) -> bool {
        self.source_locator.as_ref().is_some_and(|locator| {
            locator.page == self.page
                && !locator.rects.is_empty()
                && locator.rects.iter().all(NormalizedRectRecord::is_on_page)
        })
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslatedSegmentRecord {
    pub segment_id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review_status: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub review_warnings: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MathObjectRecord {
    pub math_id: String,
    pub segment_id: String,
    #[serde(rename = "type")]
    pub math_type: String,
    pub page: u32,
    pub placeholder: String,
    pub source: String,
    pub latex: Option<String>,
    pub confidence: f64,
    pub original_crop: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessingMetadata {
    pub model: String,
    pub source_language: String,
    pub target_language: String,
    pub created_at: String,
    pub native_page_count: u32,
    pub ocr_page_count: u32,
    pub review_level: String,
    pub reviewed_segment_count: u32,
    pub base_retained_segment_count: u32,
    pub math_object_count: u32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentProcessingPayload {
    pub source_text: String,
    pub segments: Vec<SourceSegmentRecord>,
    pub translations: Vec<TranslatedSegmentRecord>,
    pub math_objects: Vec<MathObjectRecord>,
    pub markdown: String,
    pub metadata: ProcessingMetadata,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignmentRecord {
    pub alignment_id: String,
    pub source_segment_ids: Vec<String>,
    pub target_segment_ids: Vec<String>,
    #[serde(rename = "type")]
    pub alignment_type: String,
    pub method: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderDocumentRecord {
    pub segments: Vec<SourceSegmentRecord>,
    pub translations: Vec<TranslatedSegmentRecord>,
    pub alignments: Vec<AlignmentRecord>,
}
