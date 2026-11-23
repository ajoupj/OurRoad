#pragma once

#include <opencv2/core/utility.hpp>

namespace ourroad::detail {

template <typename RowWork>
void forImageRows(int height, const RowWork& work) {
    const cv::Range rows(0, height);
#if defined(__ANDROID__)
    cv::parallel_for_(rows, work);
#else
    work(rows);
#endif
}

} // namespace ourroad::detail
