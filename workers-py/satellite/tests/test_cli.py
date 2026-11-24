import io
import sys

import pytest

from satellite.cli import main


def test_help_supports_redirected_cp949_output(monkeypatch: pytest.MonkeyPatch) -> None:
    output = io.BytesIO()
    with io.TextIOWrapper(output, encoding="cp949", write_through=True) as stdout:
        with monkeypatch.context() as patch:
            patch.setattr(sys, "stdout", stdout)
            with pytest.raises(SystemExit) as result:
                main(["--help"])
        assert result.value.code == 0
        assert "지역 코드(core.region.code)" in output.getvalue().decode("cp949")
