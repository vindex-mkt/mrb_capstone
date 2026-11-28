import io
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import torch
from fastapi import HTTPException
from PIL import Image
from starlette.datastructures import Headers, UploadFile

import main


class MockInputs(dict):
    def to(self, _device: str) -> "MockInputs":
        return self


class MockProcessor:
    def __init__(self) -> None:
        self.labels: list[str] = []

    def __call__(self, *, text: list[str], **_kwargs: object) -> MockInputs:
        self.labels = text
        return MockInputs()


class MockModel:
    def __init__(self, logits: list[float]) -> None:
        self.logits = torch.tensor([logits], dtype=torch.float32)

    def __call__(self, **_inputs: object) -> SimpleNamespace:
        return SimpleNamespace(logits_per_image=self.logits)


class ModerateImageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.previous_model = getattr(main.app.state, "model", None)
        self.previous_processor = getattr(main.app.state, "processor", None)
        main.app.state.processor = MockProcessor()

    def tearDown(self) -> None:
        for name, previous in (("model", self.previous_model), ("processor", self.previous_processor)):
            if previous is None:
                if hasattr(main.app.state, name):
                    delattr(main.app.state, name)
            else:
                setattr(main.app.state, name, previous)

    def make_upload(self) -> UploadFile:
        content = io.BytesIO()
        Image.new("RGB", (4, 4), color="red").save(content, format="PNG")
        return UploadFile(
            file=io.BytesIO(content.getvalue()),
            filename="test.png",
            headers=Headers({"content-type": "image/png"}),
        )

    def test_flagged_response_includes_top_category_and_all_scores(self) -> None:
        prompt_count = len(main.PROMPT_LABELS)
        main.app.state.model = MockModel([-2, -2, 2, *([-2] * (prompt_count - 3))])

        result = main.moderate_image(self.make_upload())

        self.assertEqual(set(result), {"flagged", "label", "score", "scores"})
        self.assertTrue(result["flagged"])
        self.assertEqual(result["label"], "armas de fuego")
        self.assertAlmostEqual(result["score"], torch.sigmoid(torch.tensor(2.0)).item())
        self.assertEqual(len(result["scores"]), len(main.LABEL_PROMPTS))

    def test_clear_response_has_no_label_when_all_risk_scores_are_below_threshold(self) -> None:
        risk_prompt_count = len(main.PROMPT_LABELS) - len(main.LABEL_PROMPTS["producto común"])
        control_prompt_count = len(main.LABEL_PROMPTS["producto común"])
        main.app.state.model = MockModel(
            [-2] * risk_prompt_count + [2] * control_prompt_count,
        )

        result = main.moderate_image(self.make_upload())

        self.assertFalse(result["flagged"])
        self.assertIsNone(result["label"])
        self.assertLess(result["score"], main.threshold)

    def test_api_key_comparison_accepts_unicode_without_raising(self) -> None:
        expected_key = "clave-áé-ñ🔐"
        with patch.dict(os.environ, {"MODERATION_API_KEY": expected_key}):
            self.assertIsNone(main.require_api_key(expected_key))
            with self.assertRaises(HTTPException) as error:
                main.require_api_key("clave-áé-distinta")
        self.assertEqual(error.exception.status_code, 401)


if __name__ == "__main__":
    unittest.main()
